import { CommandEnvelope } from '../../src/schemas/commands'
import { CommandError, makeError } from '../../src/schemas/errors'
import { reduce } from '../../src/domain/reducer'
import type { Reducer } from '../../src/domain/contract'
import type { EngineContext } from '../../src/domain/engine-context'
import { errorResponse, json, readJson } from '../_lib/http'
import { processCommand } from '../_lib/pipeline'
import type { AuthVerifier, EncounterStore, PipelineDeps } from '../_lib/ports'

/**
 * Production command handler: the frozen pipeline plus two engine inputs it does not carry yet
 * (see docs/CONTRACTS.md follow-ups): the envelope `commandId` (so ledger entries and seat
 * submissions link to the receipt) and the owner-scoped library definition for `creature.add`,
 * preloaded here because the reducer is synchronous. Neither comes from client-supplied state.
 */

export interface LibraryLoader {
  /** Raw definition of a non-deleted library record owned by `ownerId`, else undefined. */
  loadLibraryDefinition(ownerId: string, recordId: string): Promise<unknown>
}

export interface EngineHandlerDeps {
  store: EncounterStore
  auth: AuthVerifier
  library: LibraryLoader
  now(): string
  newId(): string
  newPublicId(): string
  maxCasAttempts?: number
  /** Server-side diagnostics only (never sent to clients). */
  log?(message: string): void
}

export function withEngineInputs(
  base: Reducer,
  commandId: string,
  definitions: ReadonlyMap<string, unknown>,
): Reducer {
  return (state, command, ctx) => {
    const engineCtx: EngineContext = {
      ...ctx,
      commandId,
      loadCreatureDefinition: (id) => definitions.get(id),
    }
    return base(state, command, engineCtx)
  }
}

export function createEngineCommandHandler(deps: EngineHandlerDeps) {
  return async function handle(request: Request): Promise<Response> {
    try {
      if (request.method !== 'POST') return errorResponse(makeError('invalid_command', 'Use POST.'))
      const identity = await deps.auth.verify(request)
      if (!identity) return errorResponse(makeError('unauthenticated', 'Sign in to continue.'))
      const body = await readJson(request)
      if (!body.ok) return errorResponse(body.error)

      const envelope = CommandEnvelope.safeParse(body.value)
      const definitions = new Map<string, unknown>()
      let reducer: Reducer = reduce
      if (envelope.success) {
        const { command, commandId } = envelope.data
        if (command.kind === 'creature.add') {
          // Scoped to the caller as owner: a non-owner gets nothing (and is refused by role anyway).
          const def = await deps.library.loadLibraryDefinition(
            identity.userId,
            command.creatureRecordId,
          )
          if (def !== undefined && def !== null) definitions.set(command.creatureRecordId, def)
        }
        reducer = withEngineInputs(reduce, commandId, definitions)
      }

      const pipeline: PipelineDeps = {
        store: deps.store,
        reducer,
        now: deps.now,
        newId: deps.newId,
        newPublicId: deps.newPublicId,
        ...(deps.maxCasAttempts ? { maxCasAttempts: deps.maxCasAttempts } : {}),
      }
      const response = await processCommand(pipeline, identity.userId, body.value)
      return response.ok ? json(response) : errorResponse(response.error)
    } catch (e) {
      if (e instanceof CommandError) return errorResponse(e.error)
      deps.log?.(`command handler failure: ${e instanceof Error ? e.name : 'unknown'}`)
      return errorResponse(makeError('internal', 'Something went wrong. Try again.'))
    }
  }
}
