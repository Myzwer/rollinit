import type { Ability } from '../schemas/creature'
import type { CreatureInstance, LiveStateV1 } from '../schemas/live-state'

/**
 * Read-only derivations for the DM console (action economy, ability availability). Pure and
 * side-effect free; nothing here is enforced beyond what the commands themselves check.
 */

export type AbilityAvailability =
  | { status: 'available' }
  | { status: 'used_this_turn' }
  | { status: 'insufficient'; resourceId: string }
  | { status: 'recharging'; resourceId: string }
  | { status: 'villain_used' }
  | { status: 'villain_round_used' }
  | { status: 'reaction_used' }
  | { status: 'reference' }

function usesIn(c: CreatureInstance, occurrenceId: string | null) {
  return occurrenceId ? c.abilityUses.filter((u) => u.turnOccurrenceId === occurrenceId) : []
}

function actionTypeOf(state: LiveStateV1, c: CreatureInstance, abilityId: string) {
  return state.definitions[c.definitionKey]?.abilities.find((a) => a.id === abilityId)?.actionType
}

/**
 * Whether the creature's reaction has refreshed. A reaction refreshes at the start of the
 * creature's own turn; uses carry the round and, for turns still in view, the occurrence.
 * Conservative: when the order of events cannot be proven, the reaction shows as used.
 */
export function reactionAvailable(state: LiveStateV1, c: CreatureInstance): boolean {
  const last = [...c.abilityUses]
    .reverse()
    .find((u) => actionTypeOf(state, c, u.abilityId) === 'reaction')
  if (!last) return true
  const turn = state.turn
  if (!turn) return true
  if (turn.slotId === c.slotId && turn.endedAt === null) {
    // Own turn in progress: used before it started = refreshed.
    return last.turnOccurrenceId !== turn.occurrenceId && last.at < turn.startedAt
  }
  const slotIdx = state.slots.findIndex((s) => s.id === c.slotId)
  const curIdx = state.slots.findIndex((s) => s.id === turn.slotId)
  const ownTurnPassedThisRound = slotIdx !== -1 && curIdx !== -1 && slotIdx < curIdx
  if (last.round < state.round - 1) return true
  if (last.round === state.round - 1) return ownTurnPassedThisRound
  return false
}

export function abilityAvailability(
  state: LiveStateV1,
  c: CreatureInstance,
  ability: Ability,
): AbilityAvailability {
  const def = state.definitions[c.definitionKey]
  if (ability.actionType === 'reference' || ability.actionType === 'passive') {
    return { status: 'reference' }
  }
  if (ability.cost) {
    const s = c.resources[ability.cost.resourceId]
    if (s?.kind === 'counter' && s.current < ability.cost.amount) {
      return { status: 'insufficient', resourceId: ability.cost.resourceId }
    }
    if (s?.kind === 'recharge' && !s.ready) {
      return { status: 'recharging', resourceId: ability.cost.resourceId }
    }
  }
  if (ability.actionType === 'villain') {
    const r = def?.resources.find(
      (x) => x.kind === 'villain_actions' && x.actionAbilityIds.includes(ability.id),
    )
    const s = r ? c.resources[r.id] : undefined
    if (s?.kind === 'villain_actions') {
      if (s.usedAbilityIds.includes(ability.id)) return { status: 'villain_used' }
      if (s.lastUsedRound === state.round) return { status: 'villain_round_used' }
    }
  }
  if (ability.actionType === 'reaction' && !reactionAvailable(state, c)) {
    return { status: 'reaction_used' }
  }
  if (
    (ability.actionType === 'action' || ability.actionType === 'bonus_action') &&
    state.turn?.slotId === c.slotId
  ) {
    const typeUsed = usesIn(c, state.turn.occurrenceId).some(
      (u) => actionTypeOf(state, c, u.abilityId) === ability.actionType,
    )
    if (typeUsed) return { status: 'used_this_turn' }
  }
  return { status: 'available' }
}

/**
 * Core bonus actions still available this turn. Empty when any bonus action was already used
 * (one per turn). Drives the once-per-turn End Turn reminder.
 */
export function unusedCoreAbilities(
  state: LiveStateV1,
  c: CreatureInstance,
  occurrenceId: string,
): string[] {
  const def = state.definitions[c.definitionKey]
  if (!def) return []
  const usedBonus = usesIn(c, occurrenceId).some(
    (u) => actionTypeOf(state, c, u.abilityId) === 'bonus_action',
  )
  if (usedBonus) return []
  return def.abilities
    .filter((a) => a.actionType === 'bonus_action' && a.priority === 'core')
    .filter((a) => abilityAvailability(state, c, a).status === 'available')
    .map((a) => a.id)
}

/** Live counters and their definitions, for the compact resource row. */
export function resourceRow(state: LiveStateV1, c: CreatureInstance) {
  const def = state.definitions[c.definitionKey]
  return (def?.resources ?? []).map((r) => ({ definition: r, state: c.resources[r.id] ?? null }))
}
