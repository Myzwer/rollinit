import type { CommandOf } from '../schemas/commands.js'
import type { LiveStateV1 } from '../schemas/live-state.js'
import type { Prompt, PromptOutcome } from '../schemas/prompts.js'
import { endConcentration } from './concentration.js'
import { setCurrentHp } from './damage.js'
import { definitionOf, emit, fail, findCreature, type Env } from './engine-context.js'
import { closePrompt, findOpenPrompt, isOpen, supersedeOpen } from './prompts.js'
import { resourceState } from './resources.js'

/**
 * Defeat/restore, encounter lifecycle, awards, feature toggles and prompt resolution. Zero HP
 * only flags a creature; the DM confirms defeat (never automatic death) and can always restore.
 */

function setAward(state: LiveStateV1, env: Env, participantId: string, creatureId?: string): void {
  if (!state.features.makeYourMark) fail('feature_disabled', 'Make Your Mark is turned off.')
  if (!state.participants.some((p) => p.id === participantId)) {
    fail('target_not_found', 'Player not found.')
  }
  if (creatureId !== undefined) findCreature(state, creatureId)
  state.award = { participantId, ...(creatureId ? { creatureId } : {}), at: env.now }
}

export function creatureConfirmDefeat(
  state: LiveStateV1,
  env: Env,
  cmd: CommandOf<'creature.confirm_defeat'>,
): void {
  const c = findCreature(state, cmd.creatureId)
  if (c.defeat === 'confirmed') fail('invalid_command', 'That creature is already defeated.')
  if (cmd.markParticipantId !== undefined) setAward(state, env, cmd.markParticipantId, c.id)
  c.defeat = 'confirmed'
  for (const p of state.prompts) {
    if (p.creatureId !== c.id || !isOpen(p)) continue
    if (p.kind === 'defeat_confirmation') closePrompt(p, env, 'resolved', 'defeat_confirmed')
  }
  endConcentration(state, env, c, 'defeated')
  // Pending damage stays for the DM to resolve or void; turn-bound reminders no longer apply.
  supersedeOpen(
    state,
    env,
    (p) =>
      p.creatureId === c.id &&
      (p.kind === 'recharge_check' ||
        p.kind === 'ongoing_effect' ||
        p.kind === 'cue' ||
        p.kind === 'end_turn_reminder'),
  )
  if (state.interlude) {
    const left = state.interlude.eligibleCreatureIds.filter((id) => id !== c.id)
    if (left.length > 0) state.interlude.eligibleCreatureIds = left
    else state.interlude = null
  }
  emit(env, 'creature.defeated', { creatureId: c.id })
}

export function creatureRestore(
  state: LiveStateV1,
  env: Env,
  cmd: CommandOf<'creature.restore'>,
): void {
  const c = findCreature(state, cmd.creatureId)
  if (cmd.hp !== undefined) {
    if (cmd.hp > c.hp.max) fail('invalid_command', `HP cannot exceed max HP (${c.hp.max}).`)
    setCurrentHp(state, env, c, cmd.hp)
  } else if (c.hp.current === 0) {
    fail('invalid_command', 'Enter the HP to restore this creature at.')
  }
  if (c.defeat === 'none' && cmd.hp === undefined) {
    fail('invalid_command', 'That creature is not defeated.')
  }
  c.defeat = 'none'
  for (const p of state.prompts) {
    if (p.creatureId === c.id && p.kind === 'defeat_confirmation' && isOpen(p)) {
      closePrompt(p, env, 'resolved', 'restored')
    }
  }
  emit(env, 'creature.restored', { creatureId: c.id })
}

/** Decisions that block a clean finish (pending damage is counted from the ledger). */
const UNRESOLVED_KINDS = new Set<Prompt['kind']>([
  'concentration_check',
  'defeat_confirmation',
  'correction_review',
])

export function unresolvedCount(state: LiveStateV1): number {
  const pending = state.ledger.filter((e) => e.kind === 'damage' && e.status === 'pending').length
  const prompts = state.prompts.filter((p) => isOpen(p) && UNRESOLVED_KINDS.has(p.kind)).length
  return pending + prompts
}

export function encounterEnd(state: LiveStateV1, env: Env, cmd: CommandOf<'encounter.end'>): void {
  const unresolved = unresolvedCount(state)
  if (unresolved > 0 && !cmd.finishWithUnresolved) {
    fail(
      'unresolved_items',
      unresolved === 1
        ? '1 item still needs a decision. Resolve it or finish anyway.'
        : `${unresolved} items still need a decision. Resolve them or finish anyway.`,
    )
  }
  const t = state.turn
  if (t) {
    if (t.pausedAt !== null) {
      const elapsed = Math.max(0, Date.parse(env.now) - Date.parse(t.pausedAt))
      t.accumulatedPauseMs = Math.min(1_000_000_000, t.accumulatedPauseMs + elapsed)
      t.pausedAt = null
    }
    if (t.endedAt === null) t.endedAt = env.now
  }
  state.interlude = null
  supersedeOpen(state, env, () => true)
  state.status = 'completed'
  state.completedAt = env.now
  emit(env, 'encounter.completed')
}

export function encounterAbandon(state: LiveStateV1, env: Env): void {
  state.interlude = null
  state.status = 'abandoned'
  emit(env, 'encounter.abandoned')
}

export function awardSet(state: LiveStateV1, env: Env, cmd: CommandOf<'award.set'>): void {
  if (cmd.award === null) {
    if (!state.features.makeYourMark) fail('feature_disabled', 'Make Your Mark is turned off.')
    state.award = null
  } else {
    setAward(state, env, cmd.award.participantId, cmd.award.creatureId)
  }
  emit(env, 'award.set')
}

export function featuresSet(state: LiveStateV1, env: Env, cmd: CommandOf<'features.set'>): void {
  const patch = Object.fromEntries(
    Object.entries(cmd.patch).filter(([, v]) => v !== undefined),
  ) as Partial<LiveStateV1['features']>
  state.features = { ...state.features, ...patch }
  emit(env, 'features.set')
}

// ---- prompts -----------------------------------------------------------------------------------

type ResolvableOutcome = CommandOf<'prompt.resolve'>['resolution']['outcome']

const ALLOWED: Record<Prompt['kind'], readonly ResolvableOutcome[]> = {
  damage_adjudication: [],
  concentration_check: ['maintained', 'lost'],
  recharge_check: ['recharged', 'not_recharged'],
  end_turn_reminder: ['continued', 'acknowledged'],
  defeat_confirmation: ['acknowledged'],
  cue: ['acknowledged'],
  ongoing_effect: ['continued', 'acknowledged', 'lost'],
  correction_review: ['reviewed'],
}

export function promptResolve(
  state: LiveStateV1,
  env: Env,
  cmd: CommandOf<'prompt.resolve'>,
): void {
  const p = findOpenPrompt(state, cmd.promptId)
  const outcome = cmd.resolution.outcome
  if (p.kind === 'damage_adjudication') {
    fail(
      'invalid_command',
      'Resolve pending damage by applying it, choosing an option or overriding.',
    )
  }
  if (!ALLOWED[p.kind].includes(outcome)) {
    fail('invalid_command', 'That answer does not fit this prompt.')
  }
  closePrompt(p, env, 'resolved', outcome as PromptOutcome)
  const c = p.creatureId ? findCreature(state, p.creatureId) : undefined

  if (p.kind === 'concentration_check' && outcome === 'lost' && c?.concentration) {
    if (c.concentration.abilityId === p.abilityId) endConcentration(state, env, c, 'lost')
  }
  if (p.kind === 'recharge_check' && c) {
    const r = definitionOf(state, c).resources.find((x) => x.id === p.resourceId)
    if (r) {
      const s = resourceState(c, r)
      if (s.kind === 'recharge') s.ready = outcome === 'recharged'
    }
  }
  if (p.kind === 'ongoing_effect' && outcome === 'lost' && c) {
    if (c.concentration?.abilityId === p.abilityId) endConcentration(state, env, c, 'lost')
    else c.ongoing = c.ongoing.filter((o) => o.abilityId !== p.abilityId)
  }
  emit(env, 'prompt.resolved', { kind: p.kind, outcome })
}

export function promptDefer(state: LiveStateV1, env: Env, cmd: CommandOf<'prompt.defer'>): void {
  const p = findOpenPrompt(state, cmd.promptId)
  p.status = 'deferred'
  emit(env, 'prompt.deferred', { kind: p.kind })
}

export function promptDismiss(
  state: LiveStateV1,
  env: Env,
  cmd: CommandOf<'prompt.dismiss'>,
): void {
  const p = findOpenPrompt(state, cmd.promptId)
  if (p.kind === 'damage_adjudication') {
    fail('invalid_command', 'Pending damage must be applied, overridden or voided.')
  }
  closePrompt(p, env, 'dismissed')
  emit(env, 'prompt.dismissed', { kind: p.kind })
}
