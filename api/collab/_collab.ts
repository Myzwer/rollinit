import { CreatureIntelV1 } from '../../src/schemas/collab.js'
import {
  CommandEnvelope,
  COMMAND_META,
  type CommandOf,
  type CommandResponse,
} from '../../src/schemas/commands.js'
import { CommandError, ERROR_CODES, makeError, type ErrorCode } from '../../src/schemas/errors.js'
import { PublicProjectionV1 } from '../../src/schemas/projection.js'
import { payloadHash } from '../_lib/canonical.js'

/**
 * Player collaboration writes ("row commands"). These never touch mechanical state or the
 * encounter version, so the shared encounter pipeline refuses them; they go through the guarded
 * SECURITY DEFINER row-command RPCs instead, which re-check seat membership, idempotency,
 * lifecycle, collaboration unlock and revealed target on every call.
 *
 * The server derives everything the client must not supply: the caller (verified identity),
 * attribution (seat bound to that identity, inside SQL), the suggestion's target round, and the
 * merged intel document.
 */

export const PLAYER_ROW_KINDS = [
  'nickname.set',
  'intel.update',
  'journal.add',
  'notes.save',
  'suggestion.upsert',
  'suggestion.dismiss',
  'suggestion.dismiss_all',
  'suggestions.set_opt_out',
] as const
export type PlayerRowKind = (typeof PLAYER_ROW_KINDS)[number]

export type CollabRpc =
  | 'collab_set_nickname'
  | 'collab_update_intel'
  | 'collab_add_journal'
  | 'collab_save_note'
  | 'collab_upsert_suggestion'
  | 'collab_dismiss_suggestion'
  | 'collab_dismiss_all_suggestions'
  | 'collab_set_suggestions_opt_out'

export interface IntelRow {
  data: unknown
  rev: number
}

/** Privileged store (service role). Implemented over SQL in `_sql-store.ts`. */
export interface CollabStore {
  /** The committed public projection (already allowlisted), or null when not readable. */
  publicProjection(encounterId: string): Promise<unknown | null>
  intelRow(encounterId: string, creaturePublicId: string): Promise<IntelRow | null>
  /** Calls one of the closed set of row-command RPCs and returns its jsonb result. */
  rpc(name: CollabRpc, args: unknown[]): Promise<unknown>
}

const isPlayerRowKind = (kind: string): kind is PlayerRowKind =>
  (PLAYER_ROW_KINDS as readonly string[]).includes(kind)

export async function processCollabCommand(
  store: CollabStore,
  userId: string | null,
  rawBody: unknown,
): Promise<CommandResponse> {
  try {
    if (!userId) throw new CommandError('unauthenticated', 'Sign in to continue.')
    const parsed = CommandEnvelope.safeParse(rawBody)
    if (!parsed.success) {
      const kind = (rawBody as { command?: { kind?: unknown } } | null)?.command?.kind
      if (typeof kind === 'string' && !(kind in COMMAND_META)) {
        throw new CommandError('unknown_command', 'Unknown command.')
      }
      throw new CommandError('invalid_command', 'The command is not valid.', {
        issues: parsed.error.issues.slice(0, 20).map((i) => ({
          path: i.path.join('.').slice(0, 200),
          message: i.message.slice(0, 300),
        })),
      })
    }
    const { commandId, encounterId, command } = parsed.data
    if (!isPlayerRowKind(command.kind)) {
      throw new CommandError('unsupported', 'This command is not handled here.')
    }
    const hash = payloadHash(command)
    const base = [userId, encounterId, commandId, hash]
    let raw: unknown
    switch (command.kind) {
      case 'nickname.set':
        raw = await store.rpc('collab_set_nickname', [
          ...base,
          command.creaturePublicId,
          command.nickname,
        ])
        break
      case 'intel.update': {
        const row = await store.intelRow(encounterId, command.creaturePublicId)
        const data = mergeIntel(row?.data, command.patch)
        raw = await store.rpc('collab_update_intel', [
          ...base,
          command.creaturePublicId,
          command.expectedRev,
          data,
        ])
        break
      }
      case 'journal.add':
        raw = await store.rpc('collab_add_journal', [
          ...base,
          command.creaturePublicId,
          command.text,
        ])
        break
      case 'notes.save':
        raw = await store.rpc('collab_save_note', [...base, command.text])
        break
      case 'suggestion.upsert': {
        const pub = PublicProjectionV1.safeParse(await store.publicProjection(encounterId))
        // Missing encounter and non-member must look the same; the RPC decides membership.
        const round = pub.success ? upcomingTurnRound(pub.data, command.recipientParticipantId) : 1
        raw = await store.rpc('collab_upsert_suggestion', [
          ...base,
          command.recipientParticipantId,
          round,
          command.text,
        ])
        break
      }
      case 'suggestion.dismiss':
        raw = await store.rpc('collab_dismiss_suggestion', [...base, command.suggestionId])
        break
      case 'suggestion.dismiss_all':
        raw = await store.rpc('collab_dismiss_all_suggestions', base)
        break
      case 'suggestions.set_opt_out':
        raw = await store.rpc('collab_set_suggestions_opt_out', [...base, command.optOut])
        break
    }
    return fromRpc(raw, commandId)
  } catch (e) {
    if (e instanceof CommandError) return { ok: false, error: e.error }
    return { ok: false, error: makeError('internal', 'Something went wrong. Try again.') }
  }
}

const SAFE_MESSAGES: Partial<Record<ErrorCode, string>> = {
  not_a_member: 'You are not part of this encounter.',
  invalid_lifecycle: 'That is not available right now.',
  collaboration_locked: 'Shared notes are not unlocked yet.',
  feature_disabled: 'This feature is turned off.',
  target_not_found: 'Target not found.',
  stale_revision: 'Someone else edited this first. Refresh and retry.',
  command_id_reused: 'This command id was already used.',
}

/** Translate the RPC jsonb result into the shared CommandResponse (no internals, no data echo). */
export function fromRpc(raw: unknown, commandId: string): CommandResponse {
  const r = (raw ?? {}) as Record<string, unknown>
  if (r.ok === true) {
    const status = r.status === 'duplicate' ? 'duplicate' : 'applied'
    const data =
      r.result && typeof r.result === 'object' && Object.keys(r.result).length
        ? (r.result as Record<string, unknown>)
        : undefined
    return {
      ok: true,
      result: {
        status,
        commandId,
        encounterVersion: Number(r.version ?? 0),
        ...(data ? { data } : {}),
      },
    }
  }
  const code: ErrorCode =
    typeof r.code === 'string' && r.code in ERROR_CODES ? (r.code as ErrorCode) : 'internal'
  return {
    ok: false,
    error: makeError(code, SAFE_MESSAGES[code] ?? 'Something went wrong. Try again.'),
  }
}

// ---- Intel merge ------------------------------------------------------------------------------

const IntelData = CreatureIntelV1.pick({
  suspectedAc: true,
  suspectedRange: true,
  guessedHp: true,
  believedBloodied: true,
  believedReactionUsed: true,
  damageTypeGuesses: true,
  observedTraits: true,
})
type IntelData = ReturnType<typeof IntelData.parse>

const EMPTY_INTEL: IntelData = {
  believedBloodied: 'unknown',
  believedReactionUsed: 'unknown',
  damageTypeGuesses: {},
}

/**
 * Apply a validated patch to the stored document: `null` clears a field, `undefined` leaves it.
 * An unreadable stored document starts from empty rather than propagating unknown keys.
 */
export function mergeIntel(stored: unknown, patch: CommandOf<'intel.update'>['patch']): IntelData {
  const base = IntelData.safeParse(stored)
  const next: Record<string, unknown> = { ...(base.success ? base.data : EMPTY_INTEL) }
  for (const [key, value] of Object.entries(patch)) {
    if (value === undefined) continue
    if (value === null) delete next[key]
    else next[key] = value
  }
  return IntelData.parse(next)
}

// ---- Suggestion timing --------------------------------------------------------------------------

/**
 * Round containing the recipient's upcoming turn, from the public order only. If the recipient
 * is acting now (or already acted this round) their upcoming turn is next round.
 */
export function upcomingTurnRound(pub: PublicProjectionV1, recipientId: string): number {
  const round = Math.max(1, pub.round)
  const turn = pub.turn
  if (!turn) return round
  const recipientIndex = pub.order.findIndex(
    (e) => e.kind === 'participant' && e.participantId === recipientId,
  )
  if (turn.current.kind === 'participant' && turn.current.participantId === recipientId) {
    return round + 1
  }
  const current = turn.current
  const currentIndex = pub.order.findIndex((e) =>
    current.kind === 'participant'
      ? e.kind === 'participant' && e.participantId === current.participantId
      : current.kind === 'creatures'
        ? e.kind === 'creatures' &&
          e.creaturePublicIds.some((id) => current.creaturePublicIds.includes(id))
        : false,
  )
  if (recipientIndex === -1 || currentIndex === -1) return round
  return recipientIndex > currentIndex ? round : round + 1
}
