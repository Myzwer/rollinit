import { concentrationDc, type DamageEntry } from '../schemas/damage.js'
import type { CreatureInstance, LiveStateV1 } from '../schemas/live-state.js'
import { definitionOf, emit, fail, type Env } from './engine-context.js'
import { conSaveBonus } from './damage-math.js'
import { addPrompt, supersedeOpen } from './prompts.js'
import { fireTriggers } from './triggers.js'

/**
 * Creature concentration and ongoing-effect reminders. The DM rolls every save physically; the
 * engine only computes the DC from ONE damage instance's effective damage (temp HP absorption
 * still counts as damage taken) and records maintained / lost.
 */

export const MAX_ONGOING = 10

export function endConcentration(
  state: LiveStateV1,
  env: Env,
  c: CreatureInstance,
  reason: 'lost' | 'ended' | 'replaced' | 'defeated',
): void {
  if (!c.concentration) return
  const abilityId = c.concentration.abilityId
  c.concentration = null
  if (abilityId) {
    c.ongoing = c.ongoing.filter((o) => o.abilityId !== abilityId)
    supersedeOpen(
      state,
      env,
      (p) => p.kind === 'ongoing_effect' && p.creatureId === c.id && p.abilityId === abilityId,
    )
  }
  // A later check must never claim concentration that is already gone.
  supersedeOpen(state, env, (p) => p.kind === 'concentration_check' && p.creatureId === c.id)
  emit(env, 'concentration.ended', { creatureId: c.id, reason })
  fireTriggers(state, env, c, { type: 'concentration_ended', abilityId })
}

export function startConcentration(
  state: LiveStateV1,
  env: Env,
  c: CreatureInstance,
  abilityId: string | null,
  label: string,
): void {
  endConcentration(state, env, c, 'replaced')
  c.concentration = {
    abilityId,
    label,
    startedRound: state.round,
    startedOccurrenceId: state.turn?.occurrenceId ?? null,
  }
  if (abilityId) {
    const ability = definitionOf(state, c).abilities.find((a) => a.id === abilityId)
    if (ability?.ongoingReminder) addOngoing(state, env, c, abilityId, ability.ongoingReminder)
  }
  emit(env, 'concentration.started', { creatureId: c.id, abilityId })
}

export function addOngoing(
  state: LiveStateV1,
  env: Env,
  c: CreatureInstance,
  abilityId: string,
  reminder: { when: CreatureInstance['ongoing'][number]['when']; text: string },
): void {
  c.ongoing = c.ongoing.filter((o) => o.abilityId !== abilityId)
  if (c.ongoing.length >= MAX_ONGOING)
    fail('invalid_command', 'Too many ongoing effects on this creature.')
  c.ongoing.push({
    id: env.ctx.newId(),
    abilityId,
    text: reminder.text,
    when: reminder.when,
    startedRound: state.round,
  })
}

/** One check per qualifying resolved instance while the creature is actually concentrating. */
export function requestConcentrationCheck(
  state: LiveStateV1,
  env: Env,
  c: CreatureInstance,
  entry: DamageEntry,
): void {
  if (!c.concentration || entry.status !== 'resolved' || !entry.effective) return
  const dc = concentrationDc(entry.effective.total)
  if (dc === null) return
  const bonus = conSaveBonus(definitionOf(state, c))
  const needed = dc - bonus
  addPrompt(state, env, {
    kind: 'concentration_check',
    priority: 'modal',
    creatureId: c.id,
    damageEntryId: entry.id,
    abilityId: c.concentration.abilityId,
    dc,
    conSaveBonus: bonus >= -10 && bonus <= 40 ? bonus : null,
    neededRoll: needed >= -10 && needed <= 40 ? needed : null,
  })
}

/** Ongoing reminders for a timing point (start/end of the creature's turn, round start). */
export function remindOngoing(
  state: LiveStateV1,
  env: Env,
  c: CreatureInstance,
  when: CreatureInstance['ongoing'][number]['when'],
): void {
  if (c.defeat === 'confirmed') return
  for (const o of c.ongoing) {
    if (o.when !== when) continue
    supersedeOpen(
      state,
      env,
      (p) => p.kind === 'ongoing_effect' && p.creatureId === c.id && p.abilityId === o.abilityId,
    )
    addPrompt(state, env, {
      kind: 'ongoing_effect',
      priority: 'attention',
      creatureId: c.id,
      abilityId: o.abilityId,
      text: o.text,
    })
  }
}
