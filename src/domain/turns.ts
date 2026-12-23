import type { CommandOf } from '../schemas/commands.js'
import type { CreatureInstance, InitiativeSlot, LiveStateV1 } from '../schemas/live-state.js'
import { remindOngoing } from './concentration.js'
import {
  creaturesInSlot,
  definitionOf,
  emit,
  fail,
  findCreature,
  findSlot,
  type Env,
} from './engine-context.js'
import { findAbility, markUsed } from './abilities.js'
import { isSlotActive, nextActiveSlot } from './order.js'
import { addPrompt, closePrompt, isOpen, supersedeOpen } from './prompts.js'
import { refreshPools, refreshReaction, requestRecharge, spentRecharges } from './resources.js'
import { unusedCoreAbilities } from './selectors.js'
import { fireForAll, fireTriggers } from './triggers.js'

/**
 * Turn lifecycle. Every turn start mints a NEW occurrence id (never reused, even after a rewind)
 * and is the only place start-of-turn effects run. Ending a turn opens a between-turn interlude
 * only when a legendary/villain opportunity genuinely applies; otherwise the next turn starts in
 * the same command ("next turn is one action").
 */

export const MAX_TURN_SEQ = 100000
export const MAX_ROUND = 1000

type Side = 'party' | 'enemy'

export function sideOfSlot(state: LiveStateV1, slot: InitiativeSlot): Side {
  if (slot.kind === 'participant') return 'party'
  const first = creaturesInSlot(state, slot)[0]
  return first?.allegiance === 'enemy' ? 'enemy' : 'party'
}

const sideOfCreature = (c: CreatureInstance): Side => (c.allegiance === 'enemy' ? 'enemy' : 'party')

// ---- turn start --------------------------------------------------------------------------------

function mintTurn(state: LiveStateV1, env: Env, slot: InitiativeSlot): string {
  const seq = state.nextTurnSeq
  if (seq >= MAX_TURN_SEQ) fail('internal', 'Turn counter exhausted for this encounter.')
  const occurrenceId = env.ctx.newId()
  state.turn = {
    occurrenceId,
    seq,
    slotId: slot.id,
    round: state.round,
    startedAt: env.now,
    pausedAt: state.status === 'paused' ? env.now : null,
    accumulatedPauseMs: 0,
    endedAt: null,
  }
  state.nextTurnSeq = seq + 1
  state.interlude = null
  slot.revealed = true
  // A reminder belongs to the turn it was raised in.
  supersedeOpen(state, env, (p) => p.kind === 'end_turn_reminder')
  emit(env, 'turn.started', { slotId: slot.id, round: state.round, seq })
  return occurrenceId
}

function turnStartEffects(state: LiveStateV1, env: Env, slot: InitiativeSlot): void {
  for (const c of creaturesInSlot(state, slot)) {
    refreshReaction(c, env)
    if (c.defeat === 'confirmed') continue
    const def = definitionOf(state, c)
    refreshPools(c, def, 'start_of_own_turn', env)
    // Recharge is rolled at the start of the creature's turn, and only when actually spent.
    for (const rid of spentRecharges(c, def)) requestRecharge(state, env, c, def, rid)
    remindOngoing(state, env, c, 'creature_turn_start')
    fireTriggers(state, env, c, { type: 'creature_turn_start' })
  }
}

function roundStartEffects(state: LiveStateV1, env: Env): void {
  for (const c of state.creatures) {
    if (c.defeat === 'confirmed') continue
    refreshPools(c, definitionOf(state, c), 'start_of_round', env)
    remindOngoing(state, env, c, 'round_start')
  }
  fireForAll(state, env, { type: 'round_start' })
  emit(env, 'round.started', { round: state.round })
}

/** Initiative-count triggers for counts passed while moving from `hi` (inclusive) down past `lo`. */
function passCounts(state: LiveStateV1, env: Env, hi: number, lo: number): void {
  for (const c of state.creatures) {
    for (const t of definitionOf(state, c).triggers) {
      if (t.event.type !== 'initiative_count') continue
      const n = t.event.count
      if (hi >= n && n > lo) fireTriggers(state, env, c, { type: 'initiative_count', count: n })
    }
  }
}

const initOf = (slot: InitiativeSlot): number => slot.initiative ?? Number.NEGATIVE_INFINITY

/** Start the very first turn (Begin Combat). */
export function beginFirstTurn(state: LiveStateV1, env: Env): string {
  const first = state.slots.find((s) => isSlotActive(state, s))
  if (!first) fail('invalid_command', 'Add at least one combatant before beginning combat.')
  state.round = 1
  fireForAll(state, env, { type: 'encounter_start' })
  roundStartEffects(state, env)
  passCounts(state, env, Number.POSITIVE_INFINITY, initOf(first))
  const occurrenceId = mintTurn(state, env, first)
  turnStartEffects(state, env, first)
  return occurrenceId
}

/** Start the turn after the current (ended) one, wrapping into a new round when needed. */
function startNextTurn(state: LiveStateV1, env: Env): string {
  const turn = state.turn!
  const current = findSlot(state, turn.slotId)
  const next = nextActiveSlot(state, current.id) ?? (isSlotActive(state, current) ? current : null)
  if (!next) fail('invalid_command', 'No combatant is left to take a turn.')
  const wraps = state.slots.indexOf(next) <= state.slots.indexOf(current)
  passCounts(state, env, initOf(current), wraps ? Number.NEGATIVE_INFINITY : initOf(next))
  if (wraps) {
    if (state.round >= MAX_ROUND) fail('invalid_command', 'Round limit reached.')
    state.round += 1
    roundStartEffects(state, env)
    passCounts(state, env, Number.POSITIVE_INFINITY, initOf(next))
  }
  const occurrenceId = mintTurn(state, env, next)
  turnStartEffects(state, env, next)
  return occurrenceId
}

// ---- turn end / interludes ---------------------------------------------------------------------

function endTurnEffects(state: LiveStateV1, env: Env, slot: InitiativeSlot): void {
  const side = sideOfSlot(state, slot)
  for (const c of creaturesInSlot(state, slot)) {
    if (c.defeat === 'confirmed') continue
    remindOngoing(state, env, c, 'creature_turn_end')
    fireTriggers(state, env, c, { type: 'creature_turn_end' })
  }
  for (const c of state.creatures) {
    if (c.slotId === slot.id || sideOfCreature(c) === side) continue
    fireTriggers(state, env, c, { type: 'opposing_turn_end' })
  }
}

/** Creatures (outside the ended slot) that could spend a legendary action right now. */
export function legendaryEligible(state: LiveStateV1, endedSlot: InitiativeSlot): string[] {
  return state.creatures
    .filter((c) => c.slotId !== endedSlot.id && c.defeat === 'none')
    .filter((c) => {
      const def = definitionOf(state, c)
      return def.abilities.some((a) => {
        if (a.actionType !== 'legendary' || !a.cost) return false
        const s = c.resources[a.cost.resourceId]
        return s?.kind === 'counter' && s.current >= a.cost.amount
      })
    })
    .map((c) => c.id)
}

/** Creatures with an unused villain action, after an opposing turn, if none used this round. */
export function villainEligible(state: LiveStateV1, endedSlot: InitiativeSlot): string[] {
  const side = sideOfSlot(state, endedSlot)
  return state.creatures
    .filter((c) => c.slotId !== endedSlot.id && c.defeat === 'none' && sideOfCreature(c) !== side)
    .filter((c) =>
      definitionOf(state, c).resources.some((r) => {
        if (r.kind !== 'villain_actions') return false
        const s = c.resources[r.id]
        if (s?.kind !== 'villain_actions') return false
        return (
          s.lastUsedRound !== state.round && s.usedAbilityIds.length < r.actionAbilityIds.length
        )
      }),
    )
    .map((c) => c.id)
}

/** Open the next applicable interlude kind after `after` (or none). Returns whether one opened. */
function openInterlude(
  state: LiveStateV1,
  env: Env,
  kinds: readonly ('legendary' | 'villain')[],
): boolean {
  const turn = state.turn!
  const slot = findSlot(state, turn.slotId)
  for (const kind of kinds) {
    const eligible =
      kind === 'legendary' ? legendaryEligible(state, slot) : villainEligible(state, slot)
    if (eligible.length === 0) continue
    state.interlude = {
      afterOccurrenceId: turn.occurrenceId,
      kind,
      eligibleCreatureIds: eligible.slice(0, 50),
    }
    emit(env, 'interlude.opened', { kind, count: eligible.length })
    return true
  }
  state.interlude = null
  return false
}

const AFTER: Record<'legendary' | 'villain', readonly ('legendary' | 'villain')[]> = {
  legendary: ['villain'],
  villain: [],
}

export interface AdvanceResult {
  turnOccurrenceId: string | null
  reminderPromptId?: string
}

/**
 * Shared by `turn.advance` (DM) and `turn.end_mine` (active player). The caller has already
 * passed the occurrence guard, so a duplicate/stale request can never advance a second turn.
 */
export function advance(state: LiveStateV1, env: Env, by: 'dm' | 'player'): AdvanceResult {
  const turn = state.turn
  if (!turn) fail('invalid_command', 'Combat has not started.')
  if (state.interlude) {
    fail('interlude_pending', 'Use or skip the between-turn action first.')
  }
  if (turn.endedAt === null) {
    const slot = findSlot(state, turn.slotId)
    if (by === 'dm') {
      const reminder = endTurnReminder(state, env, slot)
      if (reminder) return { turnOccurrenceId: turn.occurrenceId, reminderPromptId: reminder }
    }
    turn.endedAt = env.now
    emit(env, 'turn.ended', { slotId: slot.id, by })
    endTurnEffects(state, env, slot)
    if (openInterlude(state, env, ['legendary', 'villain'])) return { turnOccurrenceId: null }
  }
  return { turnOccurrenceId: startNextTurn(state, env) }
}

/**
 * "Meaningful unused bonus action" reminder: raised once per turn on the DM's first End Turn;
 * pressing again ends anyway. Returns the prompt id when the advance should stop.
 */
function endTurnReminder(state: LiveStateV1, env: Env, slot: InitiativeSlot): string | null {
  const turn = state.turn!
  const creatures = creaturesInSlot(state, slot).filter((c) => c.defeat === 'none')
  const ids = new Set(creatures.map((c) => c.id))
  const existing = state.prompts.filter(
    (p) =>
      p.kind === 'end_turn_reminder' &&
      p.creatureId !== undefined &&
      ids.has(p.creatureId) &&
      p.round === turn.round &&
      p.createdAt >= turn.startedAt &&
      p.status !== 'superseded',
  )
  if (existing.length > 0) {
    for (const p of existing) if (isOpen(p)) closePrompt(p, env, 'resolved', 'continued')
    return null
  }
  for (const c of creatures) {
    const unused = unusedCoreAbilities(state, c, turn.occurrenceId)
    if (unused.length === 0) continue
    const prompt = addPrompt(state, env, {
      kind: 'end_turn_reminder',
      priority: 'attention',
      creatureId: c.id,
      unusedAbilityIds: unused.slice(0, 10),
    })
    emit(env, 'turn.reminder', { creatureId: c.id })
    return prompt.id
  }
  return null
}

// ---- commands ----------------------------------------------------------------------------------

export function turnAdvance(state: LiveStateV1, env: Env): void {
  const r = advance(state, env, 'dm')
  env.data = {
    turnOccurrenceId: r.turnOccurrenceId,
    ...(r.reminderPromptId ? { reminderPromptId: r.reminderPromptId } : {}),
  }
}

export function turnEndMine(state: LiveStateV1, env: Env): void {
  const turn = state.turn
  const actor = env.ctx.actor
  if (!turn) fail('not_active_turn', 'It is not your turn.')
  const slot = findSlot(state, turn.slotId)
  if (slot.kind !== 'participant' || turn.endedAt !== null) {
    fail('not_active_turn', 'It is not your turn.')
  }
  if (!actor.participantId || slot.participantId !== actor.participantId) {
    fail('wrong_seat', 'Only the active player can end this turn.')
  }
  env.data = { turnOccurrenceId: advance(state, env, 'player').turnOccurrenceId }
}

/**
 * DM override: make `slotId` current with a fresh occurrence. Start-of-turn effects (recharge,
 * triggers, pool refresh) do not rerun; only reactions refresh, because the selected creatures'
 * turn has genuinely begun.
 */
export function turnSelect(state: LiveStateV1, env: Env, cmd: CommandOf<'turn.select'>): void {
  const slot = findSlot(state, cmd.slotId)
  if (!isSlotActive(state, slot)) {
    fail('invalid_command', 'Everyone in that initiative entry is defeated. Restore one first.')
  }
  env.data = { turnOccurrenceId: mintTurn(state, env, slot) }
  for (const c of creaturesInSlot(state, slot)) refreshReaction(c, env)
  emit(env, 'turn.selected', { slotId: slot.id })
}

/** DM override of the round number. Keeps the current occurrence; reruns no effects. */
export function roundSet(state: LiveStateV1, env: Env, cmd: CommandOf<'round.set'>): void {
  state.round = cmd.round
  if (state.turn) state.turn.round = cmd.round
  emit(env, 'round.set', { round: cmd.round })
}

export function interludeResolve(
  state: LiveStateV1,
  env: Env,
  cmd: CommandOf<'interlude.resolve'>,
): void {
  const interlude = state.interlude
  if (!interlude) fail('invalid_command', 'There is no between-turn action to resolve.')
  const action = cmd.action
  if (action.kind === 'use') {
    if (!interlude.eligibleCreatureIds.includes(action.creatureId)) {
      fail('target_not_found', 'That creature has no between-turn action now.')
    }
    const c = findCreature(state, action.creatureId)
    const ability = findAbility(state, c, action.abilityId)
    const wanted = interlude.kind === 'legendary' ? 'legendary' : 'villain'
    if (ability.actionType !== wanted) {
      fail('invalid_command', `Choose a ${wanted} action.`)
    }
    markUsed(state, env, c, ability, {
      occurrenceId: interlude.afterOccurrenceId,
      enforceVillainRound: true,
    })
    interlude.eligibleCreatureIds = interlude.eligibleCreatureIds.filter((id) => id !== c.id)
    emit(env, 'interlude.used', { creatureId: c.id, abilityId: ability.id })
    // Villain actions: one per round, so a use closes the villain window for everyone.
    if (interlude.kind === 'legendary' && interlude.eligibleCreatureIds.length > 0) return
  } else {
    emit(env, 'interlude.skipped', { kind: interlude.kind })
  }
  state.interlude = null
  if (openInterlude(state, env, AFTER[interlude.kind])) return
  env.data = { turnOccurrenceId: startNextTurn(state, env) }
}

// ---- pause / resume ----------------------------------------------------------------------------

export function pause(state: LiveStateV1, env: Env): void {
  state.status = 'paused'
  if (state.turn && state.turn.pausedAt === null) state.turn.pausedAt = env.now
  emit(env, 'encounter.paused')
}

export function resume(state: LiveStateV1, env: Env): void {
  state.status = 'active'
  const t = state.turn
  if (t && t.pausedAt !== null) {
    const elapsed = Math.max(0, Date.parse(env.now) - Date.parse(t.pausedAt))
    t.accumulatedPauseMs = Math.min(1_000_000_000, t.accumulatedPauseMs + elapsed)
    t.pausedAt = null
  }
  emit(env, 'encounter.resumed')
}
