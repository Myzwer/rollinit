import type { DamageType } from '../schemas/common.js'
import type { CommandOf } from '../schemas/commands.js'
import type {
  DamageComponent,
  DamageEntry,
  DamageSource,
  EffectiveComponent,
} from '../schemas/damage.js'
import type { CreatureInstance, LiveStateV1 } from '../schemas/live-state.js'
import type { Prompt } from '../schemas/prompts.js'
import { requestConcentrationCheck } from './concentration.js'
import {
  NORMAL_OPTION_ID,
  computeEffective,
  groupComponents,
  overrideForEffect,
  pendingDecision,
  type DefenseOverride,
} from './damage-math.js'
import { definitionOf, emit, fail, findCreature, type Env } from './engine-context.js'
import { UNAPPLIED, findDamageEntry, ledgerMeta, mutateLedger } from './ledger.js'
import { addPrompt, closePrompt, isOpen, supersedeOpen } from './prompts.js'
import { fireTriggers } from './triggers.js'

/**
 * Damage commands. One `damage.submit` = one damage instance (one hit on one target, possibly
 * several typed components). Ordinary hits resolve silently; only a known conditional defense or
 * a creature-authored adjudication trigger pends for the DM. Corrections never replay narrative
 * decisions: affected resolved prompts are flagged for explicit DM review instead.
 */

function assertGroupable(components: readonly DamageComponent[]): void {
  try {
    groupComponents(components)
  } catch {
    fail('invalid_command', 'Too much damage of one type in a single hit.')
  }
}

/** Side effects of a NEWLY resolved instance: concentration check, then creature cues. */
function afterResolved(
  state: LiveStateV1,
  env: Env,
  c: CreatureInstance,
  entry: DamageEntry,
  opts: { concentration: boolean; triggers: boolean },
): void {
  if (opts.concentration) requestConcentrationCheck(state, env, c, entry)
  if (!opts.triggers || !entry.effective || !entry.applied) return
  fireTriggers(state, env, c, { type: 'damage_received', effective: entry.effective.components })
  fireTriggers(state, env, c, {
    type: 'health_threshold',
    before: entry.applied.hpBefore,
    after: entry.applied.hpAfter,
    max: c.hp.max,
  })
  if (entry.applied.hpAfter === 0 && entry.applied.hpBefore > 0) {
    fireTriggers(state, env, c, { type: 'zero_hp' })
  }
}

/** Create a damage entry for `target`: auto-resolved, or pending with an adjudication prompt. */
function recordInstance(
  state: LiveStateV1,
  env: Env,
  target: CreatureInstance,
  source: DamageSource,
  components: DamageComponent[],
): DamageEntry {
  assertGroupable(components)
  const def = definitionOf(state, target)
  const decision = pendingDecision(def, components)
  const meta = ledgerMeta(state, env)
  if (decision) {
    const entry: DamageEntry = {
      ...meta,
      kind: 'damage',
      targetId: target.id,
      source,
      original: components,
      status: 'pending',
      pendingReason: decision.reason,
    }
    state.ledger.push(entry)
    const prompt = addPrompt(state, env, {
      kind: 'damage_adjudication',
      priority: 'attention',
      creatureId: target.id,
      damageEntryId: entry.id,
      options: decision.options,
    })
    entry.pendingPromptId = prompt.id
    emit(env, 'damage.pending', { creatureId: target.id, reason: decision.reason })
    return entry
  }
  const entry: DamageEntry = {
    ...meta,
    kind: 'damage',
    targetId: target.id,
    source,
    original: components,
    status: 'resolved',
    effective: computeEffective(def, components),
    applied: { ...UNAPPLIED },
    resolution: { kind: 'auto', by: 'system', at: env.now },
  }
  mutateLedger(state, env, target.id, () => state.ledger.push(entry))
  emit(env, 'damage.applied', { creatureId: target.id, total: entry.effective!.total })
  return entry
}

export function damageSubmit(state: LiveStateV1, env: Env, cmd: CommandOf<'damage.submit'>): void {
  const actor = env.ctx.actor
  const target = state.creatures.find((c) => c.publicId === cmd.targetPublicId)
  let source: DamageSource
  if (actor.role === 'player') {
    // Hidden, unrevealed and nonexistent targets are indistinguishable to players.
    if (!target || target.visibility !== 'visible') fail('target_not_found', 'Target not found.')
    if (cmd.onBehalfOfAllyId !== undefined) fail('forbidden', 'You cannot do that.')
    if (target.defeat === 'confirmed') fail('forbidden', 'That target can no longer take damage.')
    if (!actor.participantId) fail('not_a_member', 'You are not part of this encounter.')
    source = { kind: 'player', participantId: actor.participantId }
  } else {
    if (!target) fail('target_not_found', 'Target not found.')
    if (cmd.onBehalfOfAllyId !== undefined) {
      const ally = state.creatures.find((c) => c.id === cmd.onBehalfOfAllyId)
      if (!ally || ally.allegiance !== 'ally' || ally.id === target.id) {
        fail('target_not_found', 'Allied creature not found.')
      }
      source = { kind: 'dm_ally', creatureId: ally.id }
    } else {
      source = { kind: 'dm' }
    }
  }
  const entry = recordInstance(state, env, target, source, cmd.components)
  if (entry.status === 'resolved') {
    afterResolved(state, env, target, entry, { concentration: true, triggers: true })
  }
  env.data = { damageEntryId: entry.id, status: entry.status === 'pending' ? 'pending' : 'applied' }
}

function adjudicationPrompt(state: LiveStateV1, entry: DamageEntry) {
  const p = state.prompts.find((x) => x.id === entry.pendingPromptId)
  return p?.kind === 'damage_adjudication' ? p : undefined
}

export function damageResolve(
  state: LiveStateV1,
  env: Env,
  cmd: CommandOf<'damage.resolve'>,
): void {
  const entry = findDamageEntry(state, cmd.damageEntryId)
  if (entry.status !== 'pending') fail('invalid_command', 'That damage is not pending.')
  const target = findCreature(state, entry.targetId)
  const def = definitionOf(state, target)
  const prompt = adjudicationPrompt(state, entry)
  const r = cmd.resolution
  let effective: { components: EffectiveComponent[]; total: number }
  let optionId: string | undefined

  if (r.kind === 'apply_normal') {
    effective = computeEffective(def, entry.original)
    optionId = NORMAL_OPTION_ID
  } else if (r.kind === 'apply_option') {
    const option = prompt?.options.find((o) => o.id === r.optionId)
    if (!option) fail('target_not_found', 'That option is not available.')
    optionId = option.id
    if (option.effect === 'normal') {
      effective = computeEffective(def, entry.original)
    } else {
      const override = overrideForEffect(option.effect)
      if (!override) fail('invalid_command', 'Enter the adjusted amounts as a manual override.')
      const conditional = def.defenses.conditional?.find((d) => d.id === option.id)
      const types = conditional?.damageTypes ?? entry.original.map((c) => c.type)
      const overrides: Partial<Record<DamageType, DefenseOverride>> = {}
      for (const t of types) overrides[t] = override
      effective = computeEffective(def, entry.original, overrides)
    }
  } else {
    const originals = new Map<DamageType, number>()
    for (const c of groupComponents(entry.original)) originals.set(c.type, c.amount)
    const seen = new Set<DamageType>()
    const components = r.components.map((c) => {
      if (seen.has(c.type)) fail('invalid_command', 'List each damage type once.')
      seen.add(c.type)
      return {
        type: c.type,
        original: originals.get(c.type) ?? 0,
        effective: c.effective,
        modifier: 'manual' as const,
      }
    })
    effective = { components, total: components.reduce((n, c) => n + c.effective, 0) }
  }

  mutateLedger(state, env, target.id, () => {
    entry.status = 'resolved'
    entry.effective = effective
    entry.applied = { ...UNAPPLIED }
    entry.resolution = {
      kind: r.kind,
      by: 'dm',
      at: env.now,
      ...(r.kind === 'apply_option' ? { optionId } : {}),
    }
  })
  if (prompt && isOpen(prompt)) {
    closePrompt(
      prompt,
      env,
      'resolved',
      r.kind === 'manual_override' ? 'manual_override' : 'applied_option',
      r.kind === 'manual_override' ? undefined : optionId,
    )
  }
  emit(env, 'damage.resolved', { creatureId: target.id, total: effective.total })
  afterResolved(state, env, target, entry, { concentration: true, triggers: true })
}

/**
 * After a void/correction: retire prompts that no longer apply and flag resolved decisions that
 * depended on the old result. Returns created review prompt ids.
 */
function flagDownstream(
  state: LiveStateV1,
  env: Env,
  entry: DamageEntry,
  what: string,
): { reviewPromptIds: string[]; hadOpenCheck: boolean } {
  const c = findCreature(state, entry.targetId)
  let hadOpenCheck = false
  const affected: Prompt[] = []
  for (const p of state.prompts) {
    if (p.kind !== 'concentration_check' || p.damageEntryId !== entry.id) continue
    if (isOpen(p)) {
      hadOpenCheck = true
      closePrompt(p, env, 'superseded')
    } else if (p.status === 'resolved') {
      affected.push(p)
    }
  }
  const reasons: string[] = []
  if (affected.length > 0) reasons.push('a concentration check was already resolved for it')
  if (c.defeat === 'confirmed' && c.hp.current > 0) {
    reasons.push('the creature is confirmed defeated but now has HP')
    for (const p of state.prompts) {
      if (p.kind === 'defeat_confirmation' && p.creatureId === c.id && p.status === 'resolved') {
        affected.push(p)
      }
    }
  }
  if (reasons.length === 0) return { reviewPromptIds: [], hadOpenCheck }
  const reason = `Damage was ${what}, but ${reasons.join(' and ')}. Review and adjust if needed.`
  const ids = affected.slice(0, 10).map((p) => p.id)
  const review = addPrompt(state, env, {
    kind: 'correction_review',
    priority: 'attention',
    creatureId: c.id,
    ledgerEntryId: entry.id,
    affectedPromptIds: ids,
    reason,
  })
  entry.reviewFlag = { reason, promptIds: ids }
  return { reviewPromptIds: [review.id], hadOpenCheck }
}

/** Whether the entry can still be voided/corrected, and whether it was never applied. */
function retirable(entry: DamageEntry): { wasPending: boolean } {
  if (entry.status !== 'pending' && entry.status !== 'resolved') {
    fail('invalid_command', 'That damage was already voided.')
  }
  return { wasPending: entry.status === 'pending' }
}

/** A pending hit that is withdrawn becomes `rejected` (players see that); an applied one `voided`. */
function retire(state: LiveStateV1, env: Env, entry: DamageEntry, reason?: string): void {
  const wasPending = entry.status === 'pending'
  const meta = ledgerMeta(state, env)
  entry.status = wasPending ? 'rejected' : 'voided'
  state.ledger.push({
    ...meta,
    kind: 'void',
    voidedEntryId: entry.id,
    ...(reason ? { reason } : {}),
  })
  if (wasPending) {
    supersedeOpen(
      state,
      env,
      (p) => p.kind === 'damage_adjudication' && p.damageEntryId === entry.id,
    )
  }
}

export function damageVoid(state: LiveStateV1, env: Env, cmd: CommandOf<'damage.void'>): void {
  const entry = findDamageEntry(state, cmd.damageEntryId)
  const { wasPending } = retirable(entry)
  mutateLedger(state, env, entry.targetId, () => retire(state, env, entry, cmd.reason))
  const { reviewPromptIds } = wasPending
    ? { reviewPromptIds: [] }
    : flagDownstream(state, env, entry, 'voided')
  emit(env, wasPending ? 'damage.rejected' : 'damage.voided', { creatureId: entry.targetId })
  env.data = { reviewPromptIds }
}

export function damageCorrect(
  state: LiveStateV1,
  env: Env,
  cmd: CommandOf<'damage.correct'>,
): void {
  const old = findDamageEntry(state, cmd.damageEntryId)
  assertGroupable(cmd.components)
  const target = findCreature(state, old.targetId)
  const { wasPending } = retirable(old)
  mutateLedger(state, env, target.id, () => retire(state, env, old, cmd.reason ?? 'Corrected'))
  const flagged = wasPending
    ? { reviewPromptIds: [], hadOpenCheck: false }
    : flagDownstream(state, env, old, 'corrected')
  const replacement = recordInstance(state, env, target, old.source, cmd.components)
  if (replacement.status === 'resolved') {
    // Only an undecided check is re-issued with the corrected DC; decided ones are flagged above.
    afterResolved(state, env, target, replacement, {
      concentration: wasPending || flagged.hadOpenCheck,
      triggers: wasPending,
    })
  }
  emit(env, 'damage.corrected', { creatureId: target.id })
  env.data = { damageEntryId: replacement.id, reviewPromptIds: flagged.reviewPromptIds }
}

export function hpAdjust(state: LiveStateV1, env: Env, cmd: CommandOf<'hp.adjust'>): void {
  const c = findCreature(state, cmd.creatureId)
  const change = cmd.change
  if (change.kind === 'set' && change.field === 'max' && change.value < 1) {
    fail('invalid_command', 'Max HP must be at least 1.')
  }
  mutateLedger(state, env, c.id, () => {
    const meta = ledgerMeta(state, env)
    if (change.kind === 'heal') {
      state.ledger.push({
        ...meta,
        kind: 'heal',
        targetId: c.id,
        amount: change.amount,
        applied: { ...UNAPPLIED },
        status: 'resolved',
      })
    } else {
      state.ledger.push({
        ...meta,
        kind: 'hp_set',
        targetId: c.id,
        field: change.field,
        value: change.value,
        applied: { ...UNAPPLIED },
        status: 'resolved',
      })
    }
  })
  emit(env, 'hp.adjusted', { creatureId: c.id, kind: change.kind })
}

/** HP checkpoint used by restore (keeps the replay timeline authoritative). */
export function setCurrentHp(
  state: LiveStateV1,
  env: Env,
  c: CreatureInstance,
  value: number,
): void {
  mutateLedger(state, env, c.id, () => {
    state.ledger.push({
      ...ledgerMeta(state, env),
      kind: 'hp_set',
      targetId: c.id,
      field: 'current',
      value,
      applied: { ...UNAPPLIED },
      status: 'resolved',
    })
  })
}
