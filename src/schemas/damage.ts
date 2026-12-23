import { z } from 'zod'
import { DamageType, IsoTimestamp, StableId, Uuid, boundedInt, mediumText } from './common.js'

/**
 * Damage model.
 *
 * A damage instance is ONE adjudicated hit/effect on ONE target, made of typed components
 * (12 piercing + 15 radiant is one instance). Separate hits are separate instances.
 * Players report damage *as adjudicated at the table*; the engine applies only deterministic
 * modifiers and routes anything uncertain to the DM (pending).
 */

export const MAX_DAMAGE_COMPONENTS = 10
export const MAX_COMPONENT_AMOUNT = 9999

export const DamageComponent = z.strictObject({
  type: DamageType,
  /** Positive, finite integer. Zero/negative/NaN/Infinity/fractions are rejected. */
  amount: boundedInt(1, MAX_COMPONENT_AMOUNT),
})
export type DamageComponent = z.infer<typeof DamageComponent>

export const DamageComponents = z.array(DamageComponent).min(1).max(MAX_DAMAGE_COMPONENTS)

/** Who reported the damage. Always derived server-side from the authenticated actor. */
export const DamageSource = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('player'), participantId: Uuid }),
  z.strictObject({ kind: z.literal('dm') }),
  /** DM reports typed damage on behalf of an allied creature (ally -> enemy). */
  z.strictObject({ kind: z.literal('dm_ally'), creatureId: Uuid }),
])
export type DamageSource = z.infer<typeof DamageSource>

/** How a component's effective amount was derived (never shown to players). */
export const ModifierApplied = z.enum([
  'none',
  'resistance',
  'vulnerability',
  'resistance_and_vulnerability',
  'immunity',
  'manual', // DM override
  /**
   * The creature's defense list covering this type is `unknown`: the amount applied at face value
   * and the DM console must indicate it. Never used when a known conditional defense may apply
   * (that routes to adjudication via PendingReason `conditional_defense`).
   */
  'defenses_unknown',
])
export type ModifierApplied = z.infer<typeof ModifierApplied>

export const EffectiveComponent = z.strictObject({
  type: DamageType,
  original: boundedInt(0, MAX_COMPONENT_AMOUNT),
  effective: boundedInt(0, 100000),
  modifier: ModifierApplied,
  /** Total explicit flat reduction subtracted before resistance (absent when none applied). */
  reduction: boundedInt(1, 495).optional(),
})

/**
 * Why an instance could not be resolved automatically. Unknown (unspecified) defenses are NOT a
 * reason to pend: ordinary damage applies normally and is marked `defenses_unknown` instead.
 */
export const PendingReason = z.enum([
  'conditional_defense', // a creature-listed conditional defense may apply
  'damaging_reaction_possible', // a reaction that could alter damage may apply
])

export type EffectiveComponent = z.infer<typeof EffectiveComponent>

export const AppliedChange = z.strictObject({
  hpBefore: boundedInt(0, 100000),
  hpAfter: boundedInt(0, 100000),
  tempBefore: boundedInt(0, 100000),
  tempAfter: boundedInt(0, 100000),
  /** Effective damage in excess of HP+temp. Tracked separately: never leaks max HP. */
  overkill: boundedInt(0, 100000),
  /** Max HP around this entry, so replay across a later max change restores the right origin. */
  maxBefore: boundedInt(1, 100000),
  maxAfter: boundedInt(1, 100000),
})

export const DamageResolution = z.strictObject({
  kind: z.enum(['auto', 'apply_normal', 'apply_option', 'manual_override']),
  optionId: StableId.optional(),
  by: z.enum(['system', 'dm']),
  at: IsoTimestamp,
})

const ledgerBase = {
  id: Uuid,
  /** Monotonic per encounter. Replay order. */
  seq: boundedInt(1, 1_000_000),
  at: IsoTimestamp,
  round: boundedInt(0, 1000),
  /** Null before combat begins. */
  turnOccurrenceId: Uuid.nullable(),
  /** Receipt that created the entry (audit link). */
  commandId: Uuid,
}

export const DamageEntry = z.strictObject({
  ...ledgerBase,
  kind: z.literal('damage'),
  targetId: Uuid,
  source: DamageSource,
  original: DamageComponents,
  status: z.enum(['pending', 'resolved', 'rejected', 'voided']),
  pendingReason: PendingReason.optional(),
  pendingPromptId: Uuid.optional(),
  effective: z
    .strictObject({
      components: z.array(EffectiveComponent).min(1).max(MAX_DAMAGE_COMPONENTS),
      /** Sum of effective components. Cumulative player-facing totals sum this, not HP deltas. */
      total: boundedInt(0, 1_000_000),
    })
    .optional(),
  applied: AppliedChange.optional(),
  resolution: DamageResolution.optional(),
  /** Set when a correction changed a result that downstream decisions already depended on. */
  reviewFlag: z.strictObject({ reason: mediumText, promptIds: z.array(Uuid).max(10) }).optional(),
})
export type DamageEntry = z.infer<typeof DamageEntry>

export const HealEntry = z.strictObject({
  ...ledgerBase,
  kind: z.literal('heal'),
  targetId: Uuid,
  amount: boundedInt(1, 100000),
  applied: AppliedChange,
  status: z.enum(['resolved', 'voided']),
})

/** Manual HP / temp HP / max HP correction. Acts as a replay checkpoint. */
export const HpSetEntry = z.strictObject({
  ...ledgerBase,
  kind: z.literal('hp_set'),
  targetId: Uuid,
  field: z.enum(['current', 'max', 'temp']),
  value: boundedInt(0, 100000),
  applied: AppliedChange,
  status: z.enum(['resolved', 'voided']),
})

export type HealEntry = z.infer<typeof HealEntry>
export type HpSetEntry = z.infer<typeof HpSetEntry>

export const VoidEntry = z.strictObject({
  ...ledgerBase,
  kind: z.literal('void'),
  voidedEntryId: Uuid,
  reason: mediumText.optional(),
})

export const LedgerEntry = z.discriminatedUnion('kind', [
  DamageEntry,
  HealEntry,
  HpSetEntry,
  VoidEntry,
])
export type LedgerEntry = z.infer<typeof LedgerEntry>

/** Upper bound on ledger entries kept in the live state document (bounded JSONB). */
export const MAX_LEDGER_ENTRIES = 1000

/**
 * 2024 concentration check. `effectiveDamageTaken` is the damage from ONE instance after
 * modifiers (temp HP absorption still counts as damage taken). No save at zero damage.
 * DC = min(30, max(10, floor(damage / 2))); the DM rolls physically, success is >= DC.
 */
export function concentrationDc(effectiveDamageTaken: number): number | null {
  if (!Number.isFinite(effectiveDamageTaken) || effectiveDamageTaken <= 0) return null
  return Math.min(30, Math.max(10, Math.floor(effectiveDamageTaken / 2)))
}
