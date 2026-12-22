import type { AbilityKey, DamageType } from '@/schemas/common'
import type {
  Ability,
  AbilityActionType,
  CreatureDefinitionV1,
  DamageTypeSet,
  TacticalGroup,
} from '@/schemas/creature'
import type { CreatureInstance, LiveStateV1, ResourceState } from '@/schemas/live-state'
import type { ResourceDefinition } from '@/schemas/mechanics'

/**
 * Stat block view models (Offense / Defense / Full). Display derivation only: availability is
 * read from the authoritative resource state; nothing here spends or refreshes anything.
 */

export const GROUP_LABELS: Record<TacticalGroup, string> = {
  single_target: 'Single target',
  clustered_area: 'Clustered enemies',
  battlefield_control: 'Battlefield control',
  escape_reposition: 'Reposition',
  defense_survival: 'Defense and survival',
  support_recovery: 'Support and recovery',
  utility_reference: 'Utility and reference',
}

export const ACTION_TYPE_LABELS: Record<AbilityActionType, string> = {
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

export const formatMod = (n: number) => (n >= 0 ? `+${n}` : `${n}`)
export const scoreMod = (score: number) => Math.floor((score - 10) / 2)

// ---- Availability -----------------------------------------------------------------------------

export type AvailabilityStatus =
  'available' | 'spent' | 'not_ready' | 'round_limit' | 'used_once' | 'unlimited' | 'untracked'

export interface Availability {
  status: AvailabilityStatus
  label: string
  /** Whether "Mark used" makes sense right now (the server still decides). */
  usable: boolean
}

function villainResourceFor(def: CreatureDefinitionV1, abilityId: string) {
  return def.resources.find(
    (r): r is Extract<ResourceDefinition, { kind: 'villain_actions' }> =>
      r.kind === 'villain_actions' && r.actionAbilityIds.includes(abilityId),
  )
}

export function abilityAvailability(
  state: LiveStateV1,
  def: CreatureDefinitionV1,
  creature: CreatureInstance,
  ability: Ability,
): Availability {
  const villain = villainResourceFor(def, ability.id)
  if (villain) {
    const rs = creature.resources[villain.id]
    if (rs?.kind === 'villain_actions') {
      if (rs.usedAbilityIds.includes(ability.id))
        return { status: 'used_once', label: 'Used this encounter', usable: false }
      if (rs.lastUsedRound !== null && rs.lastUsedRound >= state.round)
        return { status: 'round_limit', label: 'One per round: used', usable: false }
      return { status: 'available', label: 'Available', usable: true }
    }
  }
  if (!ability.cost) {
    return ability.actionType === 'passive' || ability.actionType === 'reference'
      ? { status: 'untracked', label: 'Passive', usable: false }
      : { status: 'unlimited', label: 'No limit', usable: true }
  }
  const rs = creature.resources[ability.cost.resourceId]
  if (!rs) return { status: 'untracked', label: 'Not tracked', usable: true }
  switch (rs.kind) {
    case 'unlimited':
      return { status: 'unlimited', label: 'At will', usable: true }
    case 'recharge':
      return rs.ready
        ? { status: 'available', label: 'Ready', usable: true }
        : { status: 'not_ready', label: 'Recharging', usable: false }
    case 'counter': {
      const enough = rs.current >= ability.cost.amount
      const cost = ability.cost.amount > 1 ? ` · costs ${ability.cost.amount}` : ''
      return {
        status: enough ? 'available' : 'spent',
        label: `${rs.current}/${rs.max} left${cost}`,
        usable: enough,
      }
    }
    case 'villain_actions':
      return { status: 'untracked', label: 'Not tracked', usable: true }
  }
}

export interface UsageSummary {
  count: number
  lastRound: number | null
  usedThisTurn: boolean
}

export function abilityUsage(
  state: LiveStateV1,
  creature: CreatureInstance,
  abilityId: string,
): UsageSummary {
  const uses = creature.abilityUses.filter((u) => u.abilityId === abilityId)
  const occurrence = state.turn?.occurrenceId ?? null
  return {
    count: uses.length,
    lastRound: uses.length ? Math.max(...uses.map((u) => u.round)) : null,
    usedThisTurn: occurrence !== null && uses.some((u) => u.turnOccurrenceId === occurrence),
  }
}

// ---- Offense / Defense grouping ----------------------------------------------------------------

export interface AbilityGroup {
  group: TacticalGroup
  label: string
  abilities: Ability[]
}

const GROUP_ORDER = Object.keys(GROUP_LABELS) as TacticalGroup[]

/** Offense: promoted abilities grouped by tactical use. One ability may sit in several groups. */
export function offenseGroups(def: CreatureDefinitionV1): AbilityGroup[] {
  const promoted = def.abilities.filter(
    (a) => a.views.includes('offense') && a.priority !== 'reference_only',
  )
  return GROUP_ORDER.map((group) => ({
    group,
    label: GROUP_LABELS[group],
    abilities: promoted.filter((a) => a.tags.includes(group)),
  })).filter((g) => g.abilities.length > 0)
}

/** Offense items without any tactical tag still need a home. */
export function untaggedOffense(def: CreatureDefinitionV1): Ability[] {
  return def.abilities.filter(
    (a) => a.views.includes('offense') && a.priority !== 'reference_only' && a.tags.length === 0,
  )
}

/** Defense: defensive promotions plus every reaction (off-turn options). */
export function defenseAbilities(def: CreatureDefinitionV1): Ability[] {
  return def.abilities.filter(
    (a) =>
      a.priority !== 'reference_only' &&
      (a.views.includes('defense') || a.actionType === 'reaction'),
  )
}

/** Legendary and villain options, listed in Defense so between-turn choices are at hand. */
export function offTurnOptions(def: CreatureDefinitionV1): Ability[] {
  return def.abilities.filter((a) => a.actionType === 'legendary' || a.actionType === 'villain')
}

// ---- Resources -------------------------------------------------------------------------------

export interface ResourceView {
  id: string
  name: string
  kind: ResourceDefinition['kind']
  state: ResourceState | undefined
  display: string
  /** Counter resources can be stepped; recharge can be toggled. */
  control: 'counter' | 'recharge' | 'none'
  refreshNote: string | null
}

const REFRESH_NOTES: Record<string, string> = {
  start_of_own_turn: 'Refreshes at the start of its turn',
  start_of_round: 'Refreshes each round',
  manual: 'Refresh manually',
  never: 'Does not refresh',
}

export function resourceViews(
  def: CreatureDefinitionV1,
  creature: CreatureInstance,
): ResourceView[] {
  return def.resources.map((r): ResourceView => {
    const rs = creature.resources[r.id]
    let display = 'Not tracked'
    let control: ResourceView['control'] = 'none'
    if (rs?.kind === 'counter') {
      display = `${rs.current}/${rs.max}`
      control = 'counter'
    } else if (rs?.kind === 'recharge') {
      display =
        r.kind === 'recharge'
          ? `${rs.ready ? 'Ready' : 'Recharging'} (${r.threshold}–6)`
          : rs.ready
            ? 'Ready'
            : 'Recharging'
      control = 'recharge'
    } else if (rs?.kind === 'unlimited') {
      display = 'At will'
    } else if (rs?.kind === 'villain_actions' && r.kind === 'villain_actions') {
      display = `${r.actionAbilityIds.length - rs.usedAbilityIds.length}/${r.actionAbilityIds.length} left`
    }
    const refresh = 'refresh' in r ? (REFRESH_NOTES[r.refresh] ?? null) : null
    return {
      id: r.id,
      name: r.name,
      kind: r.kind,
      state: rs,
      display,
      control,
      refreshNote: refresh,
    }
  })
}

// ---- Action economy ------------------------------------------------------------------------------

export interface ActionEconomy {
  /** Only meaningful while this creature's slot holds the turn. */
  ownTurn: boolean
  action: boolean
  bonusAction: boolean
  /** Most recent round in which a reaction was marked; the DM judges refresh timing. */
  lastReactionRound: number | null
}

/** Derived from marked ability uses only. Unmarked table actions are invisible to the app. */
export function actionEconomy(
  state: LiveStateV1,
  def: CreatureDefinitionV1,
  creature: CreatureInstance,
): ActionEconomy {
  const occurrence = state.turn?.occurrenceId ?? null
  const ownTurn = state.turn?.slotId === creature.slotId
  const typeOf = new Map(def.abilities.map((a) => [a.id, a.actionType]))
  const thisTurn = creature.abilityUses.filter(
    (u) => occurrence !== null && u.turnOccurrenceId === occurrence,
  )
  const reactions = creature.abilityUses.filter((u) => typeOf.get(u.abilityId) === 'reaction')
  return {
    ownTurn,
    action: ownTurn && thisTurn.some((u) => typeOf.get(u.abilityId) === 'action'),
    bonusAction: ownTurn && thisTurn.some((u) => typeOf.get(u.abilityId) === 'bonus_action'),
    lastReactionRound: reactions.length ? Math.max(...reactions.map((u) => u.round)) : null,
  }
}

/**
 * End-turn reminder: only core bonus actions that are still usable and no bonus action marked this
 * turn. Deliberately narrow so the reminder stays meaningful (no prompt for movement, passives or
 * untracked basic attacks).
 */
export function forgottenBonusActions(
  state: LiveStateV1,
  def: CreatureDefinitionV1,
  creature: CreatureInstance,
): Ability[] {
  if (creature.defeat === 'confirmed') return []
  const economy = actionEconomy(state, def, creature)
  if (!economy.ownTurn || economy.bonusAction) return []
  return def.abilities.filter(
    (a) =>
      a.actionType === 'bonus_action' &&
      a.priority === 'core' &&
      abilityAvailability(state, def, creature, a).usable,
  )
}

// ---- Defense helpers ------------------------------------------------------------------------------

export interface SaveView {
  key: AbilityKey
  label: string
  value: number
  /** True when the source does not list the save and the score modifier is shown instead. */
  derived: boolean
}

export function saveViews(def: CreatureDefinitionV1): SaveView[] {
  return (Object.keys(ABILITY_LABELS) as AbilityKey[]).map((key) => {
    const listed = def.saves?.[key]
    return {
      key,
      label: ABILITY_LABELS[key],
      value: listed ?? scoreMod(def.abilityScores[key]),
      derived: listed === undefined,
    }
  })
}

export function describeTypeSet(set: DamageTypeSet): { text: string; unknown: boolean } {
  if (set.status === 'none') return { text: 'None', unknown: false }
  if (set.status === 'unknown') return { text: 'Not listed in source', unknown: true }
  return { text: set.types.map(titleCase).join(', '), unknown: false }
}

export function titleCase(s: string): string {
  return s.charAt(0).toUpperCase() + s.slice(1).replaceAll('_', ' ')
}

export function damageTypeLabel(t: DamageType): string {
  return titleCase(t)
}
