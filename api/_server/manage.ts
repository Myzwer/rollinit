import { z } from 'zod'
import { createLobbyState } from '../../src/domain/lobby.js'
import { buildProjections } from '../../src/domain/projection.js'
import { Uuid } from '../../src/schemas/common.js'
import { ERROR_CODES, makeError, type ApiError, type ErrorCode } from '../../src/schemas/errors.js'
import { DEFAULT_APP_SETTINGS } from '../../src/schemas/features.js'
import { generateJoinCode } from '../../src/schemas/join-code.js'
import { hashJoinCode } from '../join/_join.js'
import type { ServiceLibraryStore } from './library-store.js'
import { eq, iso, type ServiceDb } from './service-db.js'

/**
 * Owner encounter management (POST /api/encounters/manage):
 *  - `start`: the real Start Encounter service. Loads the owner's prepared encounter, builds the
 *    lobby state with the engine (`createLobbyState`) and its projections, generates a join code
 *    and creates encounter + participants + invitation hash + projections in ONE transaction.
 *    `requestId` is the client's idempotency key and becomes the encounter id: a retried start
 *    returns the same encounter (without a code; the DM can generate a new one).
 *  - `replace_join_code`: rotate the invitation; seats are preserved, the old code stops working.
 *  - `list`: the owner's live/completed runs for the encounters screen.
 * The plaintext code is returned to the DM once and never stored or logged.
 */

export const ManageRequest = z.discriminatedUnion('op', [
  z.strictObject({ op: z.literal('start'), requestId: Uuid, preparedEncounterId: Uuid }),
  z.strictObject({ op: z.literal('replace_join_code'), encounterId: Uuid }),
  z.strictObject({ op: z.literal('list') }),
])
export type ManageRequest = z.infer<typeof ManageRequest>

export type ManageResult = { ok: true; value: unknown } | { ok: false; error: ApiError }

export interface ManageDeps {
  db: ServiceDb
  library: ServiceLibraryStore
  now(): string
  newId(): string
  newPublicId(): string
  /** Join codes; injectable for deterministic tests. */
  newJoinCode?(): string
}

/** How long an unredeemed invitation stays valid (seats already claimed are unaffected). */
export const INVITE_TTL_MS = 12 * 60 * 60 * 1000

const MESSAGES: Partial<Record<ErrorCode, string>> = {
  forbidden: 'You cannot do that.',
  target_not_found: 'That encounter does not exist.',
  invalid_lifecycle: 'That encounter has already finished.',
}

function failure(raw: unknown): ManageResult {
  const code = (raw as { code?: unknown } | null)?.code
  const known: ErrorCode =
    typeof code === 'string' && code in ERROR_CODES ? (code as ErrorCode) : 'internal'
  return {
    ok: false,
    error: makeError(known, MESSAGES[known] ?? 'Something went wrong. Nothing was changed.'),
  }
}

const expiresAt = (now: string) => new Date(Date.parse(now) + INVITE_TTL_MS).toISOString()

export async function runManageOp(
  deps: ManageDeps,
  ownerId: string,
  req: ManageRequest,
): Promise<ManageResult> {
  const newCode = deps.newJoinCode ?? (() => generateJoinCode())
  switch (req.op) {
    case 'start': {
      const prepared = await deps.library.getPrepared(ownerId, req.preparedEncounterId)
      if (!prepared) return failure({ code: 'target_not_found' })
      const settings = (await deps.library.getSettings(ownerId)) ?? DEFAULT_APP_SETTINGS
      const now = deps.now()
      const { state } = createLobbyState(prepared, {
        encounterId: req.requestId,
        now,
        newId: deps.newId,
        newPublicId: deps.newPublicId,
        features: settings.defaultFeatures,
      })
      const projections = buildProjections(state, 1)
      const joinCode = newCode()
      const raw = (await deps.db.rpc('create_encounter', {
        p_owner_id: ownerId,
        p_prepared_encounter_id: prepared.id,
        p_state: state,
        p_participants: state.participants,
        p_invite_code_hash: hashJoinCode(joinCode),
        p_invite_expires_at: expiresAt(now),
        p_projections: [
          { audience: 'public', projection: projections.public },
          ...projections.seats.map((s) => ({ audience: s.participantId, projection: s })),
        ],
      })) as { ok?: unknown; status?: unknown; encounterId?: unknown } | null
      if (raw?.ok !== true) return failure(raw)
      return {
        ok: true,
        value: {
          encounterId: req.requestId,
          joinCode: raw.status === 'duplicate' ? null : joinCode,
        },
      }
    }
    case 'replace_join_code': {
      const joinCode = newCode()
      const raw = await deps.db.rpc('replace_join_code', {
        p_owner_id: ownerId,
        p_encounter_id: req.encounterId,
        p_code_hash: hashJoinCode(joinCode),
        p_expires_at: expiresAt(deps.now()),
      })
      if ((raw as { ok?: unknown } | null)?.ok !== true) return failure(raw)
      return { ok: true, value: { encounterId: req.encounterId, joinCode } }
    }
    case 'list': {
      const rows = await deps.db.select('encounters', {
        owner_id: eq(ownerId),
        select: 'id,name,status,created_at,started_at,completed_at,expires_at,keep',
        order: 'created_at.desc',
        limit: '100',
      })
      const nowMs = Date.parse(deps.now())
      const items = rows
        .filter((r) => !r.expires_at || r.keep === true || Date.parse(String(r.expires_at)) > nowMs)
        .map((r) => ({
          id: String(r.id),
          name: String(r.name),
          status: String(r.status),
          updatedAt: iso(r.completed_at ?? r.started_at ?? r.created_at),
          ...(r.expires_at ? { expiresAt: iso(r.expires_at) } : {}),
          keep: r.keep === true,
        }))
      return { ok: true, value: items }
    }
  }
}
