import type { CreatureDefinitionV1 } from '../schemas/creature.js'
import { CommandError, type ErrorCode } from '../schemas/errors.js'
import type { CreatureInstance, InitiativeSlot, LiveStateV1 } from '../schemas/live-state.js'
import type { DomainEvent, ReducerContext } from './contract.js'

/** Per-command working environment: the mutable draft plus deterministic inputs. */
export interface Env {
  ctx: ReducerContext
  now: string
  commandId: string
  events: DomainEvent[]
  data: Record<string, unknown> | undefined
}

export function createEnv(ctx: ReducerContext): Env {
  return {
    ctx,
    now: ctx.now,
    commandId: ctx.commandId,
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
