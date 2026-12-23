import type { DamageType } from '../schemas/common.js'
import type {
  ConditionalDefense,
  CreatureDefinitionV1,
  DamageTypeSet,
} from '../schemas/creature.js'
import {
  MAX_COMPONENT_AMOUNT,
  type DamageComponent,
  type EffectiveComponent,
  type ModifierApplied,
  type PendingReason,
} from '../schemas/damage.js'
import type { CreatureTrigger } from '../schemas/mechanics.js'
import type { PromptOption } from '../schemas/prompts.js'
import type { z } from 'zod'

/**
 * Pure 2024-baseline damage arithmetic. No state, no clock.
 *
 * Order per damage type inside ONE instance: same-type components are summed first, then any
 * supported flat reduction, then resistance (halve, round down), then vulnerability (double).
 * Immunity nullifies. Multiple sources of the same resistance/vulnerability never stack (types
 * are set membership). Player-reported amounts are already adjudicated (hit/save outcome), so
 * nothing here halves for saves.
 */

export interface DefenseProfile {
  immune: boolean
  resist: boolean
  vuln: boolean
  /** At least one defense list is `unknown`: no known modifier applies and none can be ruled out. */
  unknown: boolean
}

export type DefenseOverride = Partial<Pick<DefenseProfile, 'immune' | 'resist' | 'vuln'>>

const listed = (set: DamageTypeSet, type: DamageType) =>
  set.status === 'listed' && set.types.includes(type)

export function defenseProfile(def: CreatureDefinitionV1, type: DamageType): DefenseProfile {
  const d = def.defenses
  return {
    immune: listed(d.immunities, type),
    resist: listed(d.resistances, type),
    vuln: listed(d.vulnerabilities, type),
    unknown: [d.resistances, d.immunities, d.vulnerabilities].some((s) => s.status === 'unknown'),
  }
}

export function applyModifiers(
  amount: number,
  profile: DefenseProfile,
  flatReduction = 0,
): { effective: number; modifier: ModifierApplied } {
  if (profile.immune) return { effective: 0, modifier: 'immunity' }
  let a = Math.max(0, amount - flatReduction)
  if (profile.resist) a = Math.floor(a / 2)
  if (profile.vuln) a = a * 2
  const modifier: ModifierApplied =
    profile.resist && profile.vuln
      ? 'resistance_and_vulnerability'
      : profile.resist
        ? 'resistance'
        : profile.vuln
          ? 'vulnerability'
          : profile.unknown
            ? 'defenses_unknown'
            : 'none'
  return { effective: a, modifier }
}

/** Sum same-type components (first-seen order). One hit of one type never exceeds the bound. */
export function groupComponents(components: readonly DamageComponent[]): DamageComponent[] {
  const totals = new Map<DamageType, number>()
  for (const c of components) totals.set(c.type, (totals.get(c.type) ?? 0) + c.amount)
  return [...totals.entries()].map(([type, amount]) => {
    if (amount > MAX_COMPONENT_AMOUNT) {
      throw new RangeError(`Combined ${type} damage exceeds ${MAX_COMPONENT_AMOUNT}.`)
    }
    return { type, amount }
  })
}

/**
 * Explicit, always-on flat reductions per component. Each reduction applies once per damage
 * instance: its amount is consumed by the covered components in order (an immune component
 * consumes nothing), so a mixed hit is never reduced twice by the same trait.
 */
export function flatReductions(
  def: CreatureDefinitionV1,
  components: readonly DamageComponent[],
  immune: (type: DamageType) => boolean,
): number[] {
  const out = components.map(() => 0)
  for (const r of def.defenses.flatReductions ?? []) {
    let left = r.amount
    components.forEach((c, i) => {
      if (left === 0 || immune(c.type)) return
      if (r.damageTypes && !r.damageTypes.includes(c.type)) return
      const take = Math.min(left, c.amount - out[i]!)
      out[i]! += take
      left -= take
    })
  }
  return out
}

export function computeEffective(
  def: CreatureDefinitionV1,
  components: readonly DamageComponent[],
  overrides: Partial<Record<DamageType, DefenseOverride>> = {},
): { components: EffectiveComponent[]; total: number } {
  const grouped = groupComponents(components)
  const profileOf = (type: DamageType) => ({ ...defenseProfile(def, type), ...overrides[type] })
  const reductions = flatReductions(def, grouped, (t) => profileOf(t).immune)
  const out = grouped.map((c, i): EffectiveComponent => {
    const profile = profileOf(c.type)
    const reduction = reductions[i]!
    const { effective, modifier } = applyModifiers(c.amount, profile, reduction)
    return {
      type: c.type,
      original: c.amount,
      effective,
      modifier,
      ...(reduction > 0 ? { reduction } : {}),
    }
  })
  return { components: out, total: out.reduce((n, c) => n + c.effective, 0) }
}

/** Override for a conditional defense effect, applied on top of the creature's baseline. */
export function overrideForEffect(effect: ConditionalDefense['effect']): DefenseOverride | null {
  switch (effect) {
    case 'resistance':
      return { resist: true }
    case 'vulnerability':
      return { vuln: true }
    case 'immunity':
      return { immune: true }
    case 'other':
      return null
  }
}

/** Damage types of this hit that a conditional defense may concern. */
function concernedTypes(
  d: ConditionalDefense,
  components: readonly DamageComponent[],
): DamageType[] {
  const types = [...new Set(components.map((c) => c.type))]
  return d.damageTypes ? types.filter((t) => d.damageTypes!.includes(t)) : types
}

/**
 * Known conditional defenses whose application could change this hit's result. A conditional
 * resistance on a type the creature already resists (or is immune to) cannot matter and is
 * ignored so ordinary hits keep resolving silently.
 */
export function relevantConditionalDefenses(
  def: CreatureDefinitionV1,
  components: readonly DamageComponent[],
): ConditionalDefense[] {
  return (def.defenses.conditional ?? []).filter((d) =>
    concernedTypes(d, components).some((t) => {
      const p = defenseProfile(def, t)
      switch (d.effect) {
        case 'resistance':
          return !p.immune && !p.resist
        case 'vulnerability':
          return !p.immune && !p.vuln
        case 'immunity':
          return !p.immune
        case 'other':
          return true
      }
    }),
  )
}

type DamageReceivedEvent = Extract<CreatureTrigger['event'], { type: 'damage_received' }>

/** Whether a `damage_received` event matches resolved (or provisional) effective components. */
export function damageEventMatches(
  event: DamageReceivedEvent,
  effective: readonly EffectiveComponent[],
): boolean {
  const relevant = event.damageType
    ? effective.filter((c) => c.type === event.damageType)
    : effective
  const amount = relevant.reduce((n, c) => n + c.effective, 0)
  if (amount <= 0) return false
  return event.minimumEffective === undefined || amount >= event.minimumEffective
}

/**
 * Creature-authored "this damage needs adjudication" triggers (a reaction that may alter damage).
 * Evaluated against the provisional (deterministic) result before applying.
 */
export function adjudicationTriggers(
  def: CreatureDefinitionV1,
  provisional: readonly EffectiveComponent[],
): CreatureTrigger[] {
  return def.triggers.filter(
    (t) =>
      t.event.type === 'damage_received' &&
      t.operation.kind === 'prompt_adjudication' &&
      damageEventMatches(t.event, provisional),
  )
}

export interface PendingDecision {
  reason: z.infer<typeof PendingReason>
  options: z.infer<typeof PromptOption>[]
}

export const NORMAL_OPTION_ID = 'normal'

/**
 * Decide whether a hit must wait for the DM. Unknown defenses never pend (Gate 0); only a known
 * conditional defense or a creature-authored adjudication trigger does. Options are bounded (6).
 * Options with effect `other` are references: the DM resolves them with a manual override.
 */
export function pendingDecision(
  def: CreatureDefinitionV1,
  components: readonly DamageComponent[],
): PendingDecision | null {
  const conditional = relevantConditionalDefenses(def, components)
  const provisional = computeEffective(def, components).components
  const reactions = adjudicationTriggers(def, provisional)
  if (conditional.length === 0 && reactions.length === 0) return null

  const options: PendingDecision['options'] = [
    { id: NORMAL_OPTION_ID, label: 'Apply damage normally', effect: 'normal' },
  ]
  const seen = new Set<string>([NORMAL_OPTION_ID])
  for (const d of conditional) {
    if (seen.has(d.id)) continue
    seen.add(d.id)
    options.push({ id: d.id, label: d.text, effect: d.effect })
  }
  for (const t of reactions) {
    if (seen.has(t.id) || t.operation.kind !== 'prompt_adjudication') continue
    seen.add(t.id)
    options.push({ id: t.id, label: t.operation.text, effect: 'other' })
  }
  return {
    reason: conditional.length > 0 ? 'conditional_defense' : 'damaging_reaction_possible',
    options: options.slice(0, 6),
  }
}

/** Apply effective damage to HP/temp HP. Overkill is tracked separately from damage taken. */
export function absorbDamage(
  hp: { current: number; temp: number },
  total: number,
): { current: number; temp: number; overkill: number } {
  const absorbed = Math.min(hp.temp, total)
  const rest = total - absorbed
  const loss = Math.min(hp.current, rest)
  return { current: hp.current - loss, temp: hp.temp - absorbed, overkill: rest - loss }
}

/** 2024: CON save modifier as printed, else derived from the score. */
export function conSaveBonus(def: CreatureDefinitionV1): number {
  return def.saves?.con ?? Math.floor((def.abilityScores.con - 10) / 2)
}
