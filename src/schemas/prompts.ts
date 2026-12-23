import { z } from 'zod'
import { IsoTimestamp, StableId, Uuid, boundedInt, mediumText } from './common.js'
import { CuePriority } from './mechanics.js'

/**
 * DM prompt records. Prompts are durable state: they survive refresh/reconnect and are never
 * duplicated by a reconnect. Interruption hierarchy (DESIGN.md): passive reference ->
 * contextual indicator -> urgent dismissible modal (time-sensitive decisions only).
 */

export const PromptStatus = z.enum(['open', 'deferred', 'resolved', 'dismissed', 'superseded'])
export type PromptStatus = z.infer<typeof PromptStatus>

export const PromptOutcome = z.enum([
  'applied_option',
  'manual_override',
  'maintained',
  'lost',
  'recharged',
  'not_recharged',
  'continued',
  'acknowledged',
  'defeat_confirmed',
  'restored',
  'reviewed',
])
export type PromptOutcome = z.infer<typeof PromptOutcome>

export const PromptResolution = z.strictObject({
  outcome: PromptOutcome,
  optionId: StableId.optional(),
  at: IsoTimestamp,
})

const promptBase = {
  id: Uuid,
  status: PromptStatus,
  /** modal: urgent, time-sensitive and dismissible. attention: badge/list entry. */
  priority: z.enum(['modal', 'attention']),
  creatureId: Uuid.optional(),
  createdAt: IsoTimestamp,
  round: boundedInt(0, 1000),
  resolution: PromptResolution.optional(),
}

export const PromptOption = z.strictObject({
  /** "normal" or the id of a conditional defense on the creature definition. */
  id: StableId,
  label: mediumText,
  effect: z.enum(['normal', 'resistance', 'immunity', 'vulnerability', 'other']),
})

export const Prompt = z.discriminatedUnion('kind', [
  /** Conditional defense / possible reaction: DM chooses apply-normal, an option or manual. */
  z.strictObject({
    ...promptBase,
    kind: z.literal('damage_adjudication'),
    damageEntryId: Uuid,
    options: z.array(PromptOption).min(1).max(6),
  }),
  /** One per qualifying damage instance while concentrating. DM rolls the save physically. */
  z.strictObject({
    ...promptBase,
    kind: z.literal('concentration_check'),
    damageEntryId: Uuid,
    abilityId: StableId.nullable(),
    dc: boundedInt(10, 30),
    /** CON save modifier when derivable from the definition; null when unknown. */
    conSaveBonus: boundedInt(-10, 40).nullable(),
    /** Minimum d20 result needed (>= DC) when straightforward; null otherwise. */
    neededRoll: boundedInt(-10, 40).nullable(),
  }),
  z.strictObject({
    ...promptBase,
    kind: z.literal('recharge_check'),
    resourceId: StableId,
    threshold: boundedInt(2, 6),
  }),
  z.strictObject({
    ...promptBase,
    kind: z.literal('end_turn_reminder'),
    unusedAbilityIds: z.array(StableId).min(1).max(10),
  }),
  z.strictObject({
    ...promptBase,
    kind: z.literal('defeat_confirmation'),
  }),
  /** Reference cue produced by a creature trigger (never mutates state). */
  z.strictObject({
    ...promptBase,
    kind: z.literal('cue'),
    triggerId: StableId,
    cuePriority: CuePriority,
    text: mediumText,
  }),
  /** Ongoing-effect reminder (e.g. repeat save) for a tracked effect/concentration. */
  z.strictObject({
    ...promptBase,
    kind: z.literal('ongoing_effect'),
    abilityId: StableId,
    text: mediumText,
  }),
  /** A correction changed something resolved decisions depended on: DM must review. */
  z.strictObject({
    ...promptBase,
    kind: z.literal('correction_review'),
    ledgerEntryId: Uuid,
    affectedPromptIds: z.array(Uuid).max(10),
    reason: mediumText,
  }),
])
export type Prompt = z.infer<typeof Prompt>

export const MAX_PROMPTS = 300
