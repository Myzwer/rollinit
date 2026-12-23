import type { ResolvedContext } from '../../src/domain/contract.js'
import { reduce } from '../../src/domain/reducer.js'
import { suggestionTransitions } from '../../src/domain/suggestions.js'
import { CommandEnvelope, COMMAND_META, type CommandResponse } from '../../src/schemas/commands.js'
import { CommandError, ERROR_CODES, makeError, type ErrorCode } from '../../src/schemas/errors.js'
import { processCollabCommand, PLAYER_ROW_KINDS, type CollabStore } from '../collab/_collab.js'
import { errorResponse, json, readJson } from '../_lib/http.js'
import { authorizeBase, processCommand } from '../_lib/pipeline.js'
import type { AuthVerifier, PipelineDeps } from '../_lib/ports.js'
import type { ServiceEncounterStore } from './encounter-store.js'
import type { ServiceDb } from './service-db.js'

/**
 * POST /api/encounters/command: the single command endpoint. Dispatch is by the command's
 * declared commit mode (COMMAND_META), never by caller-supplied hints:
 *
 *  - `cas`: the engine pipeline (pure reducer + atomic CAS commit). Database lookups the reducer
 *    needs (owner library definitions for `creature.add`, confirmed nickname counts for the
 *    recap) are resolved here after authorization; suggestion turn-boundary transitions are
 *    derived from (previous, next) state and committed in the same transaction.
 *  - player row commands: guarded collaboration RPCs (`processCollabCommand`).
 *  - DM row commands (`seat.release`, `encounter.keep`, `encounter.delete`): owner RPCs, after the
 *    same role/lifecycle checks as the pipeline.
 */

export interface CommandHandlerDeps {
  db: ServiceDb
  store: ServiceEncounterStore
  collab: CollabStore
  auth: AuthVerifier
  now(): string
  newId(): string
  newPublicId(): string
  maxCasAttempts?: number
  /** Server-side diagnostics only (never sent to clients). */
  log?(message: string): void
}

const isPlayerRow = (kind: string) => (PLAYER_ROW_KINDS as readonly string[]).includes(kind)
const DM_ROW_KINDS = ['seat.release', 'encounter.keep', 'encounter.delete'] as const

export function pipelineDeps(deps: CommandHandlerDeps): PipelineDeps {
  return {
    store: deps.store,
    reducer: reduce,
    now: deps.now,
    newId: deps.newId,
    newPublicId: deps.newPublicId,
    ...(deps.maxCasAttempts ? { maxCasAttempts: deps.maxCasAttempts } : {}),
    commitEffects(prev, next) {
      const suggestions = suggestionTransitions(prev, next)
      return suggestions ? { suggestions } : null
    },
    async resolveContext({ command, record, access }) {
      const ctx: ResolvedContext = { libraryDefinitions: {} }
      if (command.kind === 'creature.add' && access.role === 'dm') {
        // Scoped to the encounter owner; a missing/deleted record resolves to nothing.
        const def = await deps.store.loadLibraryDefinition(record.ownerId, command.creatureRecordId)
        if (def !== undefined && def !== null) {
          ctx.libraryDefinitions = { [command.creatureRecordId]: def }
        }
      }
      if (command.kind === 'encounter.end' || record.state.status === 'completed') {
        const visible = record.state.creatures
          .filter((c) => c.visibility === 'visible')
          .map((c) => c.publicId)
        ctx.collab = { nameChangeCount: await deps.store.nameChangeCount(record.id, visible) }
      }
      return ctx
    },
  }
}

async function processDmRowCommand(
  deps: CommandHandlerDeps,
  userId: string,
  body: unknown,
): Promise<CommandResponse> {
  try {
    const parsed = CommandEnvelope.safeParse(body)
    if (!parsed.success) throw new CommandError('invalid_command', 'The command is not valid.')
    const { encounterId, commandId, command } = parsed.data
    const record = await deps.store.load(encounterId)
    const access = record ? await deps.store.resolveActor(encounterId, userId) : null
    if (!record || !access)
      throw new CommandError('not_a_member', 'You are not part of this encounter.')
    authorizeBase(command, record, access)

    let raw: unknown
    switch (command.kind) {
      case 'seat.release':
        raw = await deps.db.rpc('release_seat', {
          p_owner_id: userId,
          p_encounter_id: encounterId,
          p_participant_id: command.participantId,
        })
        break
      case 'encounter.keep':
        raw = await deps.db.rpc('set_encounter_keep', {
          p_owner_id: userId,
          p_encounter_id: encounterId,
          p_keep: command.keep,
        })
        break
      case 'encounter.delete':
        raw = await deps.db.rpc('delete_encounter', {
          p_owner_id: userId,
          p_encounter_id: encounterId,
        })
        break
      default:
        throw new CommandError('unsupported', 'This command is not handled here.')
    }
    const r = (raw ?? {}) as { ok?: unknown; code?: unknown }
    if (r.ok !== true) {
      const code: ErrorCode =
        typeof r.code === 'string' && r.code in ERROR_CODES ? (r.code as ErrorCode) : 'internal'
      throw new CommandError(code, 'That could not be done.')
    }
    return {
      ok: true,
      result: { status: 'applied', commandId, encounterVersion: record.version },
    }
  } catch (e) {
    if (e instanceof CommandError) return { ok: false, error: e.error }
    return { ok: false, error: makeError('internal', 'Something went wrong. Try again.') }
  }
}

export function createCommandHandler(deps: CommandHandlerDeps) {
  const pipeline = pipelineDeps(deps)
  return async function handle(request: Request): Promise<Response> {
    try {
      if (request.method !== 'POST') return errorResponse(makeError('invalid_command', 'Use POST.'))
      const identity = await deps.auth.verify(request)
      if (!identity) return errorResponse(makeError('unauthenticated', 'Sign in to continue.'))
      const body = await readJson(request)
      if (!body.ok) return errorResponse(body.error)

      const kind = (body.value as { command?: { kind?: unknown } } | null)?.command?.kind
      const known = typeof kind === 'string' && kind in COMMAND_META
      let response: CommandResponse
      if (known && isPlayerRow(kind)) {
        response = await processCollabCommand(deps.collab, identity.userId, body.value)
      } else if (known && (DM_ROW_KINDS as readonly string[]).includes(kind)) {
        response = await processDmRowCommand(deps, identity.userId, body.value)
      } else {
        response = await processCommand(pipeline, identity.userId, body.value)
      }
      return response.ok ? json(response) : errorResponse(response.error)
    } catch (e) {
      if (e instanceof CommandError) return errorResponse(e.error)
      deps.log?.(`command handler failure: ${e instanceof Error ? e.name : 'unknown'}`)
      return errorResponse(makeError('internal', 'Something went wrong. Try again.'))
    }
  }
}
