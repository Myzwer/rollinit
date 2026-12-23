import { z } from 'zod'
import { DamageType, StableId, boundedInt, mediumText, shortText } from './common.js'

/**
 * Declarative, closed-enum mechanics: resource definitions, trigger events and operations.
 * No scripting, no expressions, no executable AI output. Anything that cannot be expressed
 * here is kept as reference text and handled by manual DM adjudication.
 */

// ---------------------------------------------------------------------------
// Resource definitions (what a creature *can* spend). Live counters are in live-state.ts.
// ---------------------------------------------------------------------------

/** When a limited counter refreshes. Only deterministic, correctly configured pools auto-refresh. */
export const ResourceRefresh = z.enum([
  'never', // spent for the encounter
  'start_of_own_turn',
  'start_of_round',
  'manual', // DM marks refreshed; the app never guesses
])
export type ResourceRefresh = z.infer<typeof ResourceRefresh>

const resourceBase = {
  id: StableId,
  name: shortText,
}

export const ResourceDefinition = z.discriminatedUnion('kind', [
  // Legendary action points shared by legendary abilities (costs are on the ability).
  z.strictObject({
    ...resourceBase,
    kind: z.literal('legendary_actions'),
    max: boundedInt(1, 10),
    refresh: z.literal('start_of_own_turn'),
  }),
  z.strictObject({
    ...resourceBase,
    kind: z.literal('legendary_resistance'),
    max: boundedInt(1, 10),
    refresh: z.enum(['never', 'manual']),
  }),
  // Recharge abilities: "recharge on d6 roll of threshold or higher". DM rolls physically.
  z.strictObject({
    ...resourceBase,
    kind: z.literal('recharge'),
    threshold: boundedInt(2, 6),
    startsReady: z.boolean(),
  }),
  // Limited uses (per encounter or configured refresh). Legacy spell slots use this/generic.
  z.strictObject({
    ...resourceBase,
    kind: z.literal('limited_use'),
    max: boundedInt(1, 99),
    refresh: ResourceRefresh,
  }),
  // Intentionally unlimited; present so "unlimited" is explicit rather than an absent counter.
  z.strictObject({ ...resourceBase, kind: z.literal('at_will') }),
  // Generic custom pool for homebrew (e.g. a charge pool). Never interpreted by the engine.
  z.strictObject({
    ...resourceBase,
    kind: z.literal('generic_counter'),
    max: boundedInt(1, 999),
    initial: boundedInt(0, 999),
    refresh: ResourceRefresh,
  }),
  // Villain actions: separate from legendary actions. Each action once per encounter,
  // at most `perRoundLimit` per round. `recommendedOrder` is advisory, never enforced.
  z.strictObject({
    ...resourceBase,
    kind: z.literal('villain_actions'),
    actionAbilityIds: z.array(StableId).min(1).max(6),
    perRoundLimit: z.literal(1),
    recommendedOrder: z.array(StableId).max(6).optional(),
  }),
])
export type ResourceDefinition = z.infer<typeof ResourceDefinition>

// ---------------------------------------------------------------------------
// Trigger events and operations
// ---------------------------------------------------------------------------

export const HealthThreshold = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('bloodied') }), // at or below half max HP
  z.strictObject({ kind: z.literal('percent'), value: boundedInt(1, 99) }),
])

export const TriggerEvent = z.discriminatedUnion('type', [
  z.strictObject({ type: z.literal('encounter_start') }),
  z.strictObject({ type: z.literal('round_start') }),
  z.strictObject({ type: z.literal('creature_turn_start') }),
  z.strictObject({ type: z.literal('creature_turn_end') }),
  /** End of a turn belonging to a participant on the opposing side (e.g. a PC). */
  z.strictObject({ type: z.literal('opposing_turn_end') }),
  /** Uses the *resolved* (effective) damage of one damage instance. */
  z.strictObject({
    type: z.literal('damage_received'),
    damageType: DamageType.optional(),
    minimumEffective: boundedInt(1, 10000).optional(),
  }),
  z.strictObject({ type: z.literal('health_threshold'), threshold: HealthThreshold }),
  z.strictObject({ type: z.literal('zero_hp') }),
  z.strictObject({ type: z.literal('ability_used'), abilityId: StableId }),
  z.strictObject({ type: z.literal('concentration_ended'), abilityId: StableId.optional() }),
  z.strictObject({ type: z.literal('initiative_count'), count: boundedInt(-10, 60) }),
])
export type TriggerEvent = z.infer<typeof TriggerEvent>

export const CuePriority = z.enum([
  'passive', // always-visible reference text
  'contextual', // badge/indicator in context
  'prompt', // actionable prompt (urgent modal only when time-sensitive)
])
export type CuePriority = z.infer<typeof CuePriority>

export const TriggerOperation = z.discriminatedUnion('kind', [
  /** Show reference text. Never mutates state. */
  z.strictObject({ kind: z.literal('show_cue'), priority: CuePriority, text: mediumText }),
  /** Prompt the DM to roll recharge for a resource; DM marks ready / not ready. */
  z.strictObject({ kind: z.literal('prompt_recharge'), resourceId: StableId }),
  /** Deterministic refresh of a configured pool. Only supported, verified pools. */
  z.strictObject({
    kind: z.literal('refresh_resource'),
    resourceId: StableId,
    amount: z.union([z.literal('all'), boundedInt(1, 99)]),
  }),
  /** DM must adjudicate; the app only shows the exact reference text and options. */
  z.strictObject({
    kind: z.literal('prompt_adjudication'),
    text: mediumText,
    options: z.array(shortText).max(4).optional(),
  }),
])
export type TriggerOperation = z.infer<typeof TriggerOperation>

export const CreatureTrigger = z.strictObject({
  id: StableId,
  name: shortText.optional(),
  event: TriggerEvent,
  operation: TriggerOperation,
  /** Link to the originating ability by stable id (never by name). */
  sourceAbilityId: StableId.optional(),
})
export type CreatureTrigger = z.infer<typeof CreatureTrigger>
