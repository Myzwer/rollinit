import type { AbilityKey } from '@/schemas/common'
import {
  TACTICAL_GROUPS,
  type Ability,
  type CreatureDefinitionV1,
  type DamageTypeSet,
  type TacticalGroup,
} from '@/schemas/creature'
import type { CreatureTrigger, ResourceDefinition } from '@/schemas/mechanics'

/** Read-only view models for inspecting a library creature (Offense / Defense / Full). */

export const TACTICAL_GROUP_LABELS: Record<TacticalGroup, string> = {
  single_target: 'Single target',
  clustered_area: 'Clustered enemies / area',
  battlefield_control: 'Battlefield control',
  escape_reposition: 'Escape / reposition',
  defense_survival: 'Defense / survival',
  support_recovery: 'Support / recovery',
  utility_reference: 'Utility / reference',
}

export const ACTION_TYPE_LABELS: Record<Ability['actionType'], string> = {
  action: 'Action',
  bonus_action: 'Bonus action',
  reaction: 'Reaction',
  passive: 'Passive',
  legendary: 'Legendary',
  villain: 'Villain action',
  lair: 'Lair',
  reference: 'Reference',
  other: 'Other',
}

export const ABILITY_LABELS: Record<AbilityKey, string> = {
  str: 'STR',
  dex: 'DEX',
  con: 'CON',
  int: 'INT',
  wis: 'WIS',
  cha: 'CHA',
}

export interface AbilityGroup {
  group: TacticalGroup
  label: string
  abilities: Ability[]
}

/**
 * Offense: abilities promoted to the offense view, grouped by tactical use. One ability may
 * appear under several groups. Reference-only abilities stay out of Offense (Full view only).
 */
export function offenseGroups(def: CreatureDefinitionV1): AbilityGroup[] {
  const promoted = def.abilities.filter(
    (a) => a.views.includes('offense') && a.priority !== 'reference_only',
  )
  const groups: AbilityGroup[] = []
  for (const group of TACTICAL_GROUPS) {
    const abilities = promoted.filter((a) => a.tags.includes(group))
    if (abilities.length) groups.push({ group, label: TACTICAL_GROUP_LABELS[group], abilities })
  }
  const untagged = promoted.filter((a) => a.tags.length === 0)
  if (untagged.length) {
    groups.push({ group: 'utility_reference', label: 'Other', abilities: untagged })
  }
  return groups
}

/** Defense: abilities promoted to the defense view (reactions, passives, legendary resistance...). */
export function defenseAbilities(def: CreatureDefinitionV1): Ability[] {
  return def.abilities.filter((a) => a.views.includes('defense') && a.priority !== 'reference_only')
}

export function defenseSetText(set: DamageTypeSet): string {
  if (set.status === 'listed') return set.types.join(', ')
  if (set.status === 'none') return 'None'
  return 'Unknown (not listed in the source)'
}

export function abilityModifier(score: number): number {
  return Math.floor((score - 10) / 2)
}

export function signed(n: number): string {
  return n >= 0 ? `+${n}` : `${n}`
}

/** Printed save bonus when listed; otherwise the plain ability modifier, marked as derived. */
export function saveBonus(
  def: CreatureDefinitionV1,
  key: AbilityKey,
): { value: number; listed: boolean } {
  const listed = def.saves?.[key]
  if (listed !== undefined) return { value: listed, listed: true }
  return { value: abilityModifier(def.abilityScores[key]), listed: false }
}

export function speedText(def: CreatureDefinitionV1): string {
  const s = def.speeds
  const parts: string[] = []
  if (s.walk !== undefined) parts.push(`${s.walk} ft.`)
  if (s.fly !== undefined) parts.push(`fly ${s.fly} ft.`)
  if (s.swim !== undefined) parts.push(`swim ${s.swim} ft.`)
  if (s.climb !== undefined) parts.push(`climb ${s.climb} ft.`)
  if (s.burrow !== undefined) parts.push(`burrow ${s.burrow} ft.`)
  if (s.note) parts.push(s.note)
  return parts.length ? parts.join(', ') : 'Not listed'
}

const REFRESH_TEXT: Record<string, string> = {
  never: 'per encounter',
  start_of_own_turn: 'refreshes at the start of its turn',
  start_of_round: 'refreshes each round',
  manual: 'DM refreshes manually',
}

export function resourceText(r: ResourceDefinition): string {
  switch (r.kind) {
    case 'legendary_actions':
      return `${r.max} legendary actions, ${REFRESH_TEXT[r.refresh]}`
    case 'legendary_resistance':
      return `${r.max} legendary resistances, ${REFRESH_TEXT[r.refresh]}`
    case 'recharge':
      return `Recharge ${r.threshold === 6 ? '6' : `${r.threshold}–6`}${r.startsReady ? ', starts ready' : ', starts spent'}`
    case 'limited_use':
      return `${r.max} uses, ${REFRESH_TEXT[r.refresh]}`
    case 'at_will':
      return 'At will (unlimited)'
    case 'generic_counter':
      return `Counter ${r.initial}/${r.max}, ${REFRESH_TEXT[r.refresh]}`
    case 'villain_actions':
      return `${r.actionAbilityIds.length} villain actions, one per round, each once per encounter`
  }
}

const EVENT_TEXT: Record<CreatureTrigger['event']['type'], string> = {
  encounter_start: 'Encounter start',
  round_start: 'Round start',
  creature_turn_start: 'Start of its turn',
  creature_turn_end: 'End of its turn',
  opposing_turn_end: 'End of an opposing turn',
  damage_received: 'Takes damage',
  health_threshold: 'Health threshold',
  zero_hp: 'Reaches 0 HP',
  ability_used: 'Ability used',
  concentration_ended: 'Concentration ends',
  initiative_count: 'Initiative count',
}

export function triggerText(t: CreatureTrigger, def: CreatureDefinitionV1): string {
  const e = t.event
  let when = EVENT_TEXT[e.type]
  if (e.type === 'damage_received') {
    const bits = [e.damageType, e.minimumEffective ? `${e.minimumEffective}+` : null].filter(
      Boolean,
    )
    if (bits.length) when += ` (${bits.join(', ')})`
  } else if (e.type === 'health_threshold') {
    when += e.threshold.kind === 'bloodied' ? ' (bloodied)' : ` (${e.threshold.value}%)`
  } else if (e.type === 'ability_used') {
    when += ` (${def.abilities.find((a) => a.id === e.abilityId)?.name ?? e.abilityId})`
  } else if (e.type === 'initiative_count') {
    when += ` ${e.count}`
  }
  const op = t.operation
  const resourceName = (id: string) => def.resources.find((r) => r.id === id)?.name ?? id
  let what: string
  switch (op.kind) {
    case 'show_cue':
      what = op.text
      break
    case 'prompt_recharge':
      what = `Prompt recharge roll for ${resourceName(op.resourceId)}`
      break
    case 'refresh_resource':
      what = `Refresh ${resourceName(op.resourceId)} (${op.amount === 'all' ? 'all' : `+${op.amount}`})`
      break
    case 'prompt_adjudication':
      what = `DM decides: ${op.text}`
      break
  }
  return `${when}: ${what}`
}

/** Case-insensitive search over name, type, source label and tactical tags. */
export function matchesCreatureSearch(def: CreatureDefinitionV1, query: string): boolean {
  const q = query.trim().toLowerCase()
  if (!q) return true
  const hay = [
    def.name,
    def.creatureType ?? '',
    def.source.label ?? '',
    def.challengeRating ? `cr ${def.challengeRating}` : '',
    ...def.abilities.flatMap((a) => a.tags.map((t) => TACTICAL_GROUP_LABELS[t])),
  ]
    .join(' ')
    .toLowerCase()
  return q.split(/\s+/).every((term) => hay.includes(term))
}
