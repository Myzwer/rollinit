import type { CreatureDefinitionV1 } from '../schemas/creature'
import { CommandError, type ErrorCode } from '../schemas/errors'
import type { CreatureInstance, InitiativeSlot, LiveStateV1 } from '../schemas/live-state'
import type { DomainEvent, ReducerContext } from './contract'

/**
 * Reducer context as the engine reads it. `commandId` is optional so the frozen `ReducerContext`
 * stays valid; the production wiring (api/_server) supplies it so ledger entries link to the
 * receipt (and seat projections can echo the player's own command ids). Without it the engine
 * falls back to a fresh id.
 */
export interface EngineContext extends ReducerContext {
  commandId?: string
}

/** Per-command working environment: the mutable draft plus deterministic inputs. */
export interface Env {
  ctx: EngineContext
  now: string
  commandId: string
  events: DomainEvent[]
  data: Record<string, unknown> | undefined
}

export function createEnv(ctx: EngineContext): Env {
  return {
    ctx,
    now: ctx.now,
    commandId: ctx.commandId ?? ctx.newId(),
    events: [],
    data: undefined,
  }
}

export function emit(env: Env, type: string, detail?: DomainEvent['detail']): void {
  env.events.push(detail ? { type, detail } : { type })
}

/** Abort the command with a typed, safe error. Nothing is committed. */
export function fail(code: ErrorCode, message: string): never {
  throw new CommandError(code, message)
}

export function findCreature(state: LiveStateV1, id: string): CreatureInstance {
  const c = state.creatures.find((x) => x.id === id)
  if (!c) fail('target_not_found', 'Creature not found.')
  return c
}

export function findSlot(state: LiveStateV1, id: string): InitiativeSlot {
  const s = state.slots.find((x) => x.id === id)
  if (!s) fail('target_not_found', 'Initiative entry not found.')
  return s
}

export function definitionOf(state: LiveStateV1, c: CreatureInstance): CreatureDefinitionV1 {
  const def = state.definitions[c.definitionKey]
  if (!def) fail('internal', 'Creature definition snapshot is missing.')
  return def
}

export function creaturesInSlot(state: LiveStateV1, slot: InitiativeSlot): CreatureInstance[] {
  return slot.creatureIds
    .map((id) => state.creatures.find((c) => c.id === id))
    .filter((c): c is CreatureInstance => c !== undefined)
}

export const isLive = (state: LiveStateV1) => state.status === 'active' || state.status === 'paused'
