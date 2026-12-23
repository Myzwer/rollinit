import type { EffectiveComponent } from '../schemas/damage.js'
import type { CreatureInstance, LiveStateV1 } from '../schemas/live-state.js'
import type { CreatureTrigger } from '../schemas/mechanics.js'
import { definitionOf, emit, type Env } from './engine-context.js'
import { damageEventMatches } from './damage-math.js'
import { addPrompt, supersedeOpen } from './prompts.js'
import { refreshCounter, requestRecharge } from './resources.js'

/**
 * Declarative creature triggers. A trigger never executes code: it maps a supported event to one
 * closed operation (show a cue, prompt a recharge roll, refresh a configured pool, or ask the DM to
 * adjudicate). Unobservable things (positions, spell casts, PC conditions) are never detected; they
 * stay as reference text on the stat block.
 */

export type Occurrence =
  | { type: 'encounter_start' }
  | { type: 'round_start' }
  | { type: 'creature_turn_start' }
  | { type: 'creature_turn_end' }
  | { type: 'opposing_turn_end' }
  | { type: 'damage_received'; effective: readonly EffectiveComponent[] }
  | { type: 'health_threshold'; before: number; after: number; max: number }
  | { type: 'zero_hp' }
  | { type: 'ability_used'; abilityId: string }
  | { type: 'concentration_ended'; abilityId: string | null }
  | { type: 'initiative_count'; count: number }

function crossed(before: number, after: number, max: number, fractionPct: number): boolean {
  // at or below the threshold now, above it before (integer-safe comparison)
  return after * 100 <= max * fractionPct && before * 100 > max * fractionPct
}

export function matches(t: CreatureTrigger, o: Occurrence): boolean {
  const e = t.event
  if (e.type !== o.type) return false
  switch (e.type) {
    case 'damage_received':
      // Adjudication triggers act BEFORE damage applies (see damage-math pendingDecision).
      if (t.operation.kind === 'prompt_adjudication') return false
      return damageEventMatches(
        e,
        (o as Extract<Occurrence, { type: 'damage_received' }>).effective,
      )
    case 'health_threshold': {
      const h = o as Extract<Occurrence, { type: 'health_threshold' }>
      const pct = e.threshold.kind === 'bloodied' ? 50 : e.threshold.value
      return crossed(h.before, h.after, h.max, pct)
    }
    case 'ability_used':
      return e.abilityId === (o as Extract<Occurrence, { type: 'ability_used' }>).abilityId
    case 'concentration_ended': {
      const ended = (o as Extract<Occurrence, { type: 'concentration_ended' }>).abilityId
      return e.abilityId === undefined || e.abilityId === ended
    }
    case 'initiative_count':
      return e.count === (o as Extract<Occurrence, { type: 'initiative_count' }>).count
    default:
      return true
  }
}

export function fireTriggers(
  state: LiveStateV1,
  env: Env,
  c: CreatureInstance,
  o: Occurrence,
): void {
  if (c.defeat === 'confirmed' && o.type !== 'concentration_ended') return
  const def = definitionOf(state, c)
  for (const t of def.triggers) {
    if (!matches(t, o)) continue
    runOperation(state, env, c, t)
  }
}

export function fireForAll(state: LiveStateV1, env: Env, o: Occurrence): void {
  for (const c of state.creatures) fireTriggers(state, env, c, o)
}

function runOperation(state: LiveStateV1, env: Env, c: CreatureInstance, t: CreatureTrigger): void {
  const op = t.operation
  const def = definitionOf(state, c)
  emit(env, 'trigger.fired', { creatureId: c.id, triggerId: t.id })
  switch (op.kind) {
    case 'show_cue':
      // Passive cues are always-visible reference on the stat block; they never prompt.
      if (op.priority === 'passive') return
      cue(state, env, c, t.id, op.priority, op.text)
      return
    case 'prompt_adjudication':
      cue(state, env, c, t.id, 'prompt', op.text)
      return
    case 'prompt_recharge':
      requestRecharge(state, env, c, def, op.resourceId)
      return
    case 'refresh_resource':
      refreshCounter(c, def, op.resourceId, op.amount, env)
      return
  }
}

function cue(
  state: LiveStateV1,
  env: Env,
  c: CreatureInstance,
  triggerId: string,
  cuePriority: 'contextual' | 'prompt',
  text: string,
): void {
  supersedeOpen(
    state,
    env,
    (p) => p.kind === 'cue' && p.creatureId === c.id && p.triggerId === triggerId,
  )
  addPrompt(state, env, {
    kind: 'cue',
    priority: 'attention',
    creatureId: c.id,
    triggerId,
    cuePriority,
    text,
  })
}
