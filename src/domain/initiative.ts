import type { CommandOf } from '../schemas/commands.js'
import type { InitiativeSlot, LiveStateV1 } from '../schemas/live-state.js'
import { emit, fail, findSlot, isLive, type Env } from './engine-context.js'
import { sortSlots } from './order.js'
import { beginFirstTurn } from './turns.js'

/**
 * Initiative collection and Begin Combat. Players submit their own physical total; the DM can
 * enter/override any slot. Order is computed only when combat begins (and re-sorted if the DM
 * changes a total mid-combat). Progressive reveal is tracked per slot via `revealed`.
 */

export const MAX_PARTICIPANTS = 12
export const MAX_SLOTS = 80
export const MAX_TIEBREAK = 1000

export function nextTiebreak(state: LiveStateV1): number {
  const max = state.slots.reduce((m, s) => Math.max(m, s.tiebreak), -1)
  return Math.min(MAX_TIEBREAK, max + 1)
}

export function participantSlot(
  state: LiveStateV1,
  participantId: string,
): InitiativeSlot | undefined {
  return state.slots.find((s) => s.kind === 'participant' && s.participantId === participantId)
}

/** Keep live order sorted after a total or membership change; the current turn is by slot id. */
export function resortIfLive(state: LiveStateV1): void {
  if (isLive(state)) state.slots = sortSlots(state.slots)
}

export function initiativeSubmit(
  state: LiveStateV1,
  env: Env,
  cmd: CommandOf<'initiative.submit'>,
): void {
  const pid = env.ctx.actor.participantId
  const slot = pid ? participantSlot(state, pid) : undefined
  if (!slot) fail('not_a_member', 'You are not part of this encounter.')
  slot.initiative = cmd.initiative
  slot.initiativeSource = 'player'
  emit(env, 'initiative.submitted', { slotId: slot.id })
}

export function initiativeSet(
  state: LiveStateV1,
  env: Env,
  cmd: CommandOf<'initiative.set'>,
): void {
  const slot = findSlot(state, cmd.slotId)
  if (cmd.initiative === null && isLive(state)) {
    fail('invalid_command', 'Initiative cannot be cleared once combat has started.')
  }
  slot.initiative = cmd.initiative
  slot.initiativeSource = cmd.initiative === null ? null : 'dm'
  if (cmd.tiebreak !== undefined) slot.tiebreak = cmd.tiebreak
  resortIfLive(state)
  emit(env, 'initiative.set', { slotId: slot.id })
}

export function participantAddTemporary(
  state: LiveStateV1,
  env: Env,
  cmd: CommandOf<'participant.add_temporary'>,
): void {
  if (state.participants.length >= MAX_PARTICIPANTS) {
    fail('invalid_command', `An encounter can have at most ${MAX_PARTICIPANTS} players.`)
  }
  if (state.slots.length >= MAX_SLOTS) fail('invalid_command', 'Too many initiative entries.')
  const id = env.ctx.newId()
  state.participants.push({ id, kind: 'temp_pc', displayName: cmd.displayName })
  state.slots.push({
    id: env.ctx.newId(),
    kind: 'participant',
    participantId: id,
    creatureIds: [],
    initiative: null,
    initiativeSource: null,
    tiebreak: nextTiebreak(state),
    revealed: false,
  })
  emit(env, 'participant.added')
  env.data = { participantId: id }
}

export function combatBegin(state: LiveStateV1, env: Env): void {
  const missing = state.slots.filter((s) => s.initiative === null).length
  if (missing > 0) {
    fail(
      'unresolved_items',
      missing === 1
        ? '1 initiative entry still needs a total.'
        : `${missing} initiative entries still need a total.`,
    )
  }
  state.slots = sortSlots(state.slots)
  state.status = 'active'
  state.startedAt = env.now
  const occurrenceId = beginFirstTurn(state, env)
  emit(env, 'combat.begun')
  env.data = { turnOccurrenceId: occurrenceId }
}
