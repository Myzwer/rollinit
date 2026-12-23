import type { Ability } from '../schemas/creature.js'
import type { CommandOf } from '../schemas/commands.js'
import type { CreatureInstance, LiveStateV1 } from '../schemas/live-state.js'
import type { ResourceDefinition } from '../schemas/mechanics.js'
import { addOngoing, endConcentration, startConcentration } from './concentration.js'
import { definitionOf, emit, fail, findCreature, type Env } from './engine-context.js'
import { supersedeOpen } from './prompts.js'
import { resourceState } from './resources.js'
import { fireTriggers } from './triggers.js'

/**
 * Ability usage and resource overrides. Marking an ability used is an explicit DM record (never
 * inferred from expanding its description). Spending is deterministic; anything the app cannot
 * observe stays the DM's call through `resource.set`.
 */

export const MAX_ABILITY_USES = 200

type VillainDef = Extract<ResourceDefinition, { kind: 'villain_actions' }>

export function villainResourceFor(
  state: LiveStateV1,
  c: CreatureInstance,
  abilityId: string,
): VillainDef | undefined {
  return definitionOf(state, c).resources.find(
    (r): r is VillainDef => r.kind === 'villain_actions' && r.actionAbilityIds.includes(abilityId),
  )
}

export function findAbility(state: LiveStateV1, c: CreatureInstance, abilityId: string): Ability {
  const a = definitionOf(state, c).abilities.find((x) => x.id === abilityId)
  if (!a) fail('target_not_found', 'Ability not found.')
  return a
}

export interface MarkUsedOptions {
  occurrenceId: string | null
  /** Interludes enforce the one-villain-action-per-round limit; a direct DM mark is an override. */
  enforceVillainRound: boolean
}

export function markUsed(
  state: LiveStateV1,
  env: Env,
  c: CreatureInstance,
  ability: Ability,
  opts: MarkUsedOptions,
): void {
  const def = definitionOf(state, c)
  if (ability.cost) {
    const r = def.resources.find((x) => x.id === ability.cost!.resourceId)
    if (!r) fail('target_not_found', 'Resource not found.')
    const s = resourceState(c, r)
    if (s.kind === 'counter') {
      if (s.current < ability.cost.amount) {
        fail('invalid_command', `Not enough ${r.name} remaining. Adjust it in Overrides if needed.`)
      }
      s.current -= ability.cost.amount
    } else if (s.kind === 'recharge') {
      if (!s.ready) fail('invalid_command', `${r.name} has not recharged.`)
      s.ready = false
    }
  }
  const villain = villainResourceFor(state, c, ability.id)
  if (villain) {
    const s = resourceState(c, villain)
    if (s.kind === 'villain_actions') {
      if (s.usedAbilityIds.includes(ability.id)) {
        fail('invalid_command', 'That villain action was already used this encounter.')
      }
      if (opts.enforceVillainRound && s.lastUsedRound === state.round) {
        fail('invalid_command', 'A villain action was already used this round.')
      }
      s.usedAbilityIds.push(ability.id)
      s.lastUsedRound = state.round
    }
  }
  c.abilityUses.push({
    abilityId: ability.id,
    round: state.round,
    turnOccurrenceId: opts.occurrenceId,
    at: env.now,
  })
  if (c.abilityUses.length > MAX_ABILITY_USES) c.abilityUses.shift()
  if (ability.actionType === 'reaction') c.reaction = { ...c.reaction, spent: true }
  emit(env, 'ability.used', { creatureId: c.id, abilityId: ability.id })

  if (ability.concentration) startConcentration(state, env, c, ability.id, ability.name)
  else if (ability.ongoingReminder) addOngoing(state, env, c, ability.id, ability.ongoingReminder)
  fireTriggers(state, env, c, { type: 'ability_used', abilityId: ability.id })
}

export function abilityMarkUsed(
  state: LiveStateV1,
  env: Env,
  cmd: CommandOf<'ability.mark_used'>,
): void {
  const c = findCreature(state, cmd.creatureId)
  const ability = findAbility(state, c, cmd.abilityId)
  markUsed(state, env, c, ability, {
    occurrenceId: state.turn?.occurrenceId ?? null,
    enforceVillainRound: false,
  })
}

/** Undo the most recent use: refunds its cost and drops what it started. Fires no triggers. */
export function abilityUndoUse(
  state: LiveStateV1,
  env: Env,
  cmd: CommandOf<'ability.undo_use'>,
): void {
  const c = findCreature(state, cmd.creatureId)
  const ability = findAbility(state, c, cmd.abilityId)
  const idx = c.abilityUses.map((u) => u.abilityId).lastIndexOf(ability.id)
  if (idx === -1) fail('target_not_found', 'No recorded use to undo.')
  const [use] = c.abilityUses.splice(idx, 1)
  const def = definitionOf(state, c)

  if (ability.cost) {
    const r = def.resources.find((x) => x.id === ability.cost!.resourceId)
    const s = r ? resourceState(c, r) : undefined
    if (s?.kind === 'counter') s.current = Math.min(s.max, s.current + ability.cost.amount)
    if (s?.kind === 'recharge') s.ready = true
  }
  const villain = villainResourceFor(state, c, ability.id)
  if (villain) {
    const s = resourceState(c, villain)
    if (s.kind === 'villain_actions') {
      s.usedAbilityIds = s.usedAbilityIds.filter((id) => id !== ability.id)
      const rounds = c.abilityUses
        .filter((u) => villain.actionAbilityIds.includes(u.abilityId))
        .map((u) => u.round)
      s.lastUsedRound = rounds.length ? Math.max(...rounds) : null
    }
  }
  if (
    c.concentration?.abilityId === ability.id &&
    c.concentration.startedOccurrenceId === (use?.turnOccurrenceId ?? null)
  ) {
    c.concentration = null
    supersedeOpen(state, env, (p) => p.kind === 'concentration_check' && p.creatureId === c.id)
  }
  if (ability.actionType === 'reaction') {
    const since = c.reaction.refreshedAt
    const reactionIds = new Set(
      def.abilities.filter((a) => a.actionType === 'reaction').map((a) => a.id),
    )
    c.reaction = {
      ...c.reaction,
      spent: c.abilityUses.some(
        (u) => reactionIds.has(u.abilityId) && (since === null || u.at >= since),
      ),
    }
  }
  c.ongoing = c.ongoing.filter((o) => o.abilityId !== ability.id)
  supersedeOpen(
    state,
    env,
    (p) => p.kind === 'ongoing_effect' && p.creatureId === c.id && p.abilityId === ability.id,
  )
  emit(env, 'ability.use_undone', { creatureId: c.id, abilityId: ability.id })
}

export function resourceSet(state: LiveStateV1, env: Env, cmd: CommandOf<'resource.set'>): void {
  const c = findCreature(state, cmd.creatureId)
  const r = definitionOf(state, c).resources.find((x) => x.id === cmd.resourceId)
  if (!r) fail('target_not_found', 'Resource not found.')
  const s = resourceState(c, r)
  const v = cmd.value
  if (v.kind === 'counter') {
    if (s.kind !== 'counter') fail('invalid_command', 'That resource is not a counter.')
    if (v.current > s.max) fail('invalid_command', `${r.name} cannot exceed ${s.max}.`)
    s.current = v.current
  } else {
    if (s.kind !== 'recharge') fail('invalid_command', 'That resource does not recharge.')
    s.ready = v.ready
    if (v.ready) {
      supersedeOpen(
        state,
        env,
        (p) => p.kind === 'recharge_check' && p.creatureId === c.id && p.resourceId === r.id,
      )
    }
  }
  emit(env, 'resource.set', { creatureId: c.id, resourceId: r.id })
}

export function concentrationSet(
  state: LiveStateV1,
  env: Env,
  cmd: CommandOf<'concentration.set'>,
): void {
  const c = findCreature(state, cmd.creatureId)
  if (cmd.action.kind === 'end') {
    if (!c.concentration) fail('invalid_command', 'That creature is not concentrating.')
    endConcentration(state, env, c, 'ended')
    return
  }
  if (cmd.action.abilityId !== null) findAbility(state, c, cmd.action.abilityId)
  startConcentration(state, env, c, cmd.action.abilityId, cmd.action.label)
}
