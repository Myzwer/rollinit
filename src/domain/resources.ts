import type { CreatureDefinitionV1 } from '../schemas/creature.js'
import type { CreatureInstance, LiveStateV1, ResourceState } from '../schemas/live-state.js'
import type { ResourceDefinition, ResourceRefresh } from '../schemas/mechanics.js'
import { emit, type Env } from './engine-context.js'
import { addPrompt, supersedeOpen } from './prompts.js'

/**
 * Resource pools. Only deterministic, correctly configured pools refresh automatically
 * (legendary actions at the start of the creature's own turn; limited/generic pools with an
 * explicit `start_of_own_turn` / `start_of_round` refresh). `never` and `manual` pools are only
 * changed by the DM. Recharge never rolls: the DM rolls physically and answers a prompt.
 */

export function initialResources(def: CreatureDefinitionV1): Record<string, ResourceState> {
  const out: Record<string, ResourceState> = {}
  for (const r of def.resources) out[r.id] = initialResource(r)
  return out
}

function initialResource(r: ResourceDefinition): ResourceState {
  switch (r.kind) {
    case 'legendary_actions':
    case 'legendary_resistance':
    case 'limited_use':
      return { kind: 'counter', current: r.max, max: r.max }
    case 'generic_counter':
      return { kind: 'counter', current: r.initial, max: r.max }
    case 'recharge':
      return { kind: 'recharge', ready: r.startsReady }
    case 'at_will':
      return { kind: 'unlimited' }
    case 'villain_actions':
      return { kind: 'villain_actions', usedAbilityIds: [], lastUsedRound: null }
  }
}

function refreshOf(r: ResourceDefinition): ResourceRefresh | null {
  switch (r.kind) {
    case 'legendary_actions':
    case 'legendary_resistance':
    case 'limited_use':
    case 'generic_counter':
      return r.refresh
    default:
      return null
  }
}

/** Ensure a live resource state exists for a definition resource (repairs absent entries). */
export function resourceState(c: CreatureInstance, r: ResourceDefinition): ResourceState {
  const existing = c.resources[r.id]
  if (existing) return existing
  const fresh = initialResource(r)
  c.resources[r.id] = fresh
  return fresh
}

export function refreshPools(
  c: CreatureInstance,
  def: CreatureDefinitionV1,
  when: 'start_of_own_turn' | 'start_of_round',
  env: Env,
): void {
  for (const r of def.resources) {
    if (refreshOf(r) !== when) continue
    const s = resourceState(c, r)
    if (s.kind === 'counter' && s.current !== s.max) {
      s.current = s.max
      emit(env, 'resource.refreshed', { creatureId: c.id, resourceId: r.id })
    }
  }
}

/** A creature's reaction refreshes when its own turn starts (or the DM selects that turn). */
export function refreshReaction(c: CreatureInstance, env: Env): void {
  if (c.reaction.spent) emit(env, 'reaction.refreshed', { creatureId: c.id })
  c.reaction = { spent: false, refreshedAt: env.now }
}

/** Deterministic refresh requested by a trigger (`refresh_resource`). Counters only. */
export function refreshCounter(
  c: CreatureInstance,
  def: CreatureDefinitionV1,
  resourceId: string,
  amount: number | 'all',
  env: Env,
): void {
  const r = def.resources.find((x) => x.id === resourceId)
  if (!r) return
  const s = resourceState(c, r)
  if (s.kind !== 'counter') return
  const next = amount === 'all' ? s.max : Math.min(s.max, s.current + amount)
  if (next !== s.current) {
    s.current = next
    emit(env, 'resource.refreshed', { creatureId: c.id, resourceId })
  }
}

/** Prompt the DM to roll recharge, only when the resource is actually spent. One open prompt per resource. */
export function requestRecharge(
  state: LiveStateV1,
  env: Env,
  c: CreatureInstance,
  def: CreatureDefinitionV1,
  resourceId: string,
): void {
  const r = def.resources.find((x) => x.id === resourceId)
  if (!r || r.kind !== 'recharge') return
  const s = resourceState(c, r)
  if (s.kind !== 'recharge' || s.ready) return
  supersedeOpen(
    state,
    env,
    (p) => p.kind === 'recharge_check' && p.creatureId === c.id && p.resourceId === resourceId,
  )
  addPrompt(state, env, {
    kind: 'recharge_check',
    priority: 'attention',
    creatureId: c.id,
    resourceId,
    threshold: r.threshold,
  })
}

/** Spent recharge resources of a creature (every recharge pool is rolled at its turn start). */
export function spentRecharges(c: CreatureInstance, def: CreatureDefinitionV1): string[] {
  return def.resources
    .filter((r) => r.kind === 'recharge')
    .filter((r) => {
      const s = c.resources[r.id]
      return s?.kind === 'recharge' && !s.ready
    })
    .map((r) => r.id)
}
