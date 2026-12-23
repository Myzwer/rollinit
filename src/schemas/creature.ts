import { z } from 'zod'
import {
  AbilityKey,
  DamageType,
  SchemaVersion1,
  StableId,
  boundedInt,
  fullText,
  mediumText,
  optionalShortText,
  shortText,
} from './common.js'
import { CreatureTrigger, ResourceDefinition } from './mechanics.js'

/**
 * CreatureSchemaV1: the single reusable creature definition format. Both the external JSON
 * import path and the optional preparation-only AI importer must converge on this schema.
 *
 * Principles
 * - Unknown is explicit. Optional unknowns are never defaulted to 0 / "no resistance".
 * - Original text is preserved (`referenceText`, `ability.fullText`); summaries are additive.
 * - Mechanics are closed enums. Anything unsupported/uncertain is flagged for manual reference.
 * - Dice strings are display-only reference; nothing here rolls dice.
 * - Executable links (cost, triggers, synergies) use stable ids, never names.
 */

// ---- Tactical classification (separate from action type) -------------------------------

export const TACTICAL_GROUPS = [
  'single_target',
  'clustered_area',
  'battlefield_control',
  'escape_reposition',
  'defense_survival',
  'support_recovery',
  'utility_reference',
] as const
export const TacticalGroup = z.enum(TACTICAL_GROUPS)
export type TacticalGroup = z.infer<typeof TacticalGroup>

export const ABILITY_ACTION_TYPES = [
  'action',
  'bonus_action',
  'reaction',
  'passive',
  'legendary',
  'villain',
  'lair',
  'reference',
  'other',
] as const
export const AbilityActionType = z.enum(ABILITY_ACTION_TYPES)
export type AbilityActionType = z.infer<typeof AbilityActionType>

/** Where an ability is promoted. Every ability is always present in the Full view. */
export const AbilityView = z.enum(['offense', 'defense'])

/** core: show prominently; situational: show collapsed; reference_only: Full view only. */
export const AbilityPriority = z.enum(['core', 'situational', 'reference_only'])

// ---- Abilities ---------------------------------------------------------------------------

export const AbilityMechanics = z.strictObject({
  attackBonus: boundedInt(-10, 40).optional(),
  saveDc: boundedInt(1, 40).optional(),
  saveAbility: AbilityKey.optional(),
  range: optionalShortText.optional(),
  area: optionalShortText.optional(),
  /** Reference display only. Never parsed, never rolled. */
  damage: z
    .array(
      z.strictObject({
        expression: z.string().trim().min(1).max(40),
        type: DamageType.optional(),
      }),
    )
    .max(6)
    .optional(),
  effects: z.array(mediumText).max(6).optional(),
})

export const AbilitySynergy = z.strictObject({
  text: mediumText,
  /** Executable links reference stable ids. Free-form wording stays in `text`. */
  relatedAbilityIds: z.array(StableId).max(6).optional(),
})

export const Ability = z.strictObject({
  id: StableId,
  name: shortText,
  actionType: AbilityActionType,
  /** Concise mechanics including range/area, DC, save, attack bonus, damage/effects. */
  summary: mediumText,
  mechanics: AbilityMechanics.optional(),
  /** Original wording supplied by the owner. Preserved verbatim for the Full view. */
  fullText: fullText,
  /** One ability may appear in more than one tactical group. */
  tags: z.array(TacticalGroup).max(4),
  views: z.array(AbilityView).max(2),
  priority: AbilityPriority,
  /** Resource spent when used (legendary cost, recharge, limited use, generic pool...). */
  cost: z.strictObject({ resourceId: StableId, amount: boundedInt(1, 99) }).optional(),
  /** Using this ability starts creature concentration (DM tracks start/replace/end). */
  concentration: z.boolean().optional(),
  /** Reminder shown while the ability's ongoing effect is active (e.g. repeat saves). */
  ongoingReminder: z
    .strictObject({
      when: z.enum(['creature_turn_start', 'creature_turn_end', 'round_start']),
      text: mediumText,
    })
    .optional(),
  synergies: z.array(AbilitySynergy).max(5).optional(),
  /**
   * Set when the source mechanic is conditional/unobservable/unsupported. The app shows the
   * exact reference text and the DM adjudicates; nothing is invented or automated.
   */
  manualAdjudication: z.strictObject({ reason: mediumText }).optional(),
})
export type Ability = z.infer<typeof Ability>

// ---- Defenses ----------------------------------------------------------------------------

/** Explicit tri-state so "not listed in the source" is never confused with "has none". */
const DamageTypeSet = z.discriminatedUnion('status', [
  z.strictObject({ status: z.literal('listed'), types: z.array(DamageType).min(1).max(13) }),
  z.strictObject({ status: z.literal('none') }),
  z.strictObject({ status: z.literal('unknown') }),
])
export type DamageTypeSet = z.infer<typeof DamageTypeSet>

export const ConditionalDefense = z.strictObject({
  id: StableId,
  /** Exact reference wording from the source. */
  text: mediumText,
  effect: z.enum(['resistance', 'immunity', 'vulnerability', 'other']),
  /** Damage types for which the condition may matter. Absent: any damage. */
  damageTypes: z.array(DamageType).min(1).max(13).optional(),
  /** Applicability can never be proven electronically: always DM-adjudicated. */
  approval: z.literal('dm_required'),
})
export type ConditionalDefense = z.infer<typeof ConditionalDefense>

/**
 * An explicitly defined, ALWAYS-ON flat reduction (e.g. "bludgeoning, piercing and slashing
 * damage it takes is reduced by 3"). Applied automatically before resistance. Anything that
 * depends on an unobservable condition (armor worn, a reaction, "nonmagical", the attacker) is
 * NOT a flat reduction: model it as a `conditional` defense with effect `other` so the DM decides.
 */
export const FlatDamageReduction = z.strictObject({
  id: StableId,
  /** Exact reference wording from the source. */
  text: mediumText,
  amount: boundedInt(1, 99),
  /** Damage types it applies to. Absent: every damage type. */
  damageTypes: z.array(DamageType).min(1).max(13).optional(),
})
export type FlatDamageReduction = z.infer<typeof FlatDamageReduction>

export const CreatureDefenses = z.strictObject({
  resistances: DamageTypeSet,
  immunities: DamageTypeSet,
  vulnerabilities: DamageTypeSet,
  conditionImmunities: z.array(shortText).max(20).optional(),
  conditional: z.array(ConditionalDefense).max(10).optional(),
  flatReductions: z.array(FlatDamageReduction).max(5).optional(),
})

// ---- Creature ----------------------------------------------------------------------------

const Speed = boundedInt(0, 1000)

export const CreatureSource = z.strictObject({
  kind: z.enum(['published', 'homebrew', 'text_excerpt', 'other']),
  /** Owner's own label, e.g. "Homebrew pack A" (no third-party content shipped in Git). */
  label: optionalShortText.optional(),
  note: mediumText.optional(),
})

export const CreatureDefinitionV1Base = z.strictObject({
  schemaVersion: SchemaVersion1,
  name: shortText,
  source: CreatureSource,
  size: optionalShortText.optional(),
  creatureType: optionalShortText.optional(),
  challengeRating: z.string().trim().max(8).optional(),
  hp: z.strictObject({
    average: boundedInt(1, 100000),
    formula: z.string().trim().max(40).optional(),
  }),
  ac: z.strictObject({ value: boundedInt(0, 40), note: optionalShortText.optional() }),
  speeds: z.strictObject({
    walk: Speed.optional(),
    fly: Speed.optional(),
    swim: Speed.optional(),
    climb: Speed.optional(),
    burrow: Speed.optional(),
    note: optionalShortText.optional(),
  }),
  abilityScores: z.strictObject({
    str: boundedInt(1, 30),
    dex: boundedInt(1, 30),
    con: boundedInt(1, 30),
    int: boundedInt(1, 30),
    wis: boundedInt(1, 30),
    cha: boundedInt(1, 30),
  }),
  /** Explicit saving-throw bonuses as printed. Absent key: not listed (engine derives from score). */
  saves: z.partialRecord(AbilityKey, boundedInt(-10, 40)).optional(),
  initiativeBonus: boundedInt(-10, 40).optional(),
  skills: z
    .array(z.strictObject({ name: shortText, bonus: boundedInt(-10, 40) }))
    .max(30)
    .optional(),
  senses: z.array(shortText).max(10).optional(),
  languages: z.array(shortText).max(20).optional(),
  defenses: CreatureDefenses,
  abilities: z.array(Ability).max(60),
  resources: z.array(ResourceDefinition).max(20),
  triggers: z.array(CreatureTrigger).max(30),
  /** Succinct mechanical summary derived at preparation time. */
  summary: mediumText.optional(),
  /** Owner-editable creature-specific note. Not a global encounter note. */
  dmNote: mediumText.optional(),
  /** Whole original stat block text/description as supplied, preserved for the Full view. */
  referenceText: fullText.optional(),
  /** Importer/validator flags: unsupported or uncertain mechanics preserved as reference. */
  flags: z
    .array(
      z.strictObject({
        code: z.enum(['unsupported_mechanic', 'uncertain_extraction', 'manual_reference']),
        message: mediumText,
        abilityId: StableId.optional(),
      }),
    )
    .max(30)
    .optional(),
})

function ensureUnique(
  ids: string[],
  label: string,
  ctx: z.RefinementCtx,
  basePath: (string | number)[],
) {
  const seen = new Set<string>()
  ids.forEach((id, i) => {
    if (seen.has(id)) {
      ctx.addIssue({
        code: 'custom',
        path: [...basePath, i, 'id'],
        message: `Duplicate ${label} id "${id}". Ids must be unique within a creature.`,
      })
    }
    seen.add(id)
  })
}

/** Cross-reference validation: stable ids must resolve. Reject, never guess. */
export const CreatureDefinitionV1 = CreatureDefinitionV1Base.superRefine((c, ctx) => {
  ensureUnique(
    c.abilities.map((a) => a.id),
    'ability',
    ctx,
    ['abilities'],
  )
  ensureUnique(
    c.resources.map((r) => r.id),
    'resource',
    ctx,
    ['resources'],
  )
  ensureUnique(
    c.triggers.map((t) => t.id),
    'trigger',
    ctx,
    ['triggers'],
  )
  ensureUnique(
    (c.defenses.conditional ?? []).map((d) => d.id),
    'conditional defense',
    ctx,
    ['defenses', 'conditional'],
  )

  const abilityById = new Map(c.abilities.map((a) => [a.id, a]))
  const resourceById = new Map(c.resources.map((r) => [r.id, r]))

  c.abilities.forEach((a, i) => {
    if (a.cost) {
      const r = resourceById.get(a.cost.resourceId)
      if (!r) {
        ctx.addIssue({
          code: 'custom',
          path: ['abilities', i, 'cost', 'resourceId'],
          message: `Unknown resource id "${a.cost.resourceId}".`,
        })
      } else if (a.actionType === 'legendary' && r.kind !== 'legendary_actions') {
        ctx.addIssue({
          code: 'custom',
          path: ['abilities', i, 'cost', 'resourceId'],
          message: 'A legendary ability must spend a legendary_actions resource.',
        })
      }
    }
    a.synergies?.forEach((s, j) =>
      s.relatedAbilityIds?.forEach((rid, k) => {
        if (!abilityById.has(rid)) {
          ctx.addIssue({
            code: 'custom',
            path: ['abilities', i, 'synergies', j, 'relatedAbilityIds', k],
            message: `Unknown ability id "${rid}".`,
          })
        }
      }),
    )
  })

  c.resources.forEach((r, i) => {
    if (r.kind !== 'villain_actions') return
    for (const [k, id] of r.actionAbilityIds.entries()) {
      const a = abilityById.get(id)
      if (!a) {
        ctx.addIssue({
          code: 'custom',
          path: ['resources', i, 'actionAbilityIds', k],
          message: `Unknown ability id "${id}".`,
        })
      } else if (a.actionType !== 'villain') {
        ctx.addIssue({
          code: 'custom',
          path: ['resources', i, 'actionAbilityIds', k],
          message: `Ability "${id}" must have actionType "villain".`,
        })
      }
    }
    r.recommendedOrder?.forEach((id, k) => {
      if (!r.actionAbilityIds.includes(id)) {
        ctx.addIssue({
          code: 'custom',
          path: ['resources', i, 'recommendedOrder', k],
          message: `"${id}" is not one of this resource's villain actions.`,
        })
      }
    })
  })

  c.triggers.forEach((t, i) => {
    if (t.sourceAbilityId && !abilityById.has(t.sourceAbilityId)) {
      ctx.addIssue({
        code: 'custom',
        path: ['triggers', i, 'sourceAbilityId'],
        message: `Unknown ability id "${t.sourceAbilityId}".`,
      })
    }
    if (t.event.type === 'ability_used' && !abilityById.has(t.event.abilityId)) {
      ctx.addIssue({
        code: 'custom',
        path: ['triggers', i, 'event', 'abilityId'],
        message: `Unknown ability id "${t.event.abilityId}".`,
      })
    }
    const op = t.operation
    if (op.kind === 'prompt_recharge' || op.kind === 'refresh_resource') {
      const r = resourceById.get(op.resourceId)
      if (!r) {
        ctx.addIssue({
          code: 'custom',
          path: ['triggers', i, 'operation', 'resourceId'],
          message: `Unknown resource id "${op.resourceId}".`,
        })
      } else if (op.kind === 'prompt_recharge' && r.kind !== 'recharge') {
        ctx.addIssue({
          code: 'custom',
          path: ['triggers', i, 'operation', 'resourceId'],
          message: 'prompt_recharge requires a recharge resource.',
        })
      } else if (
        op.kind === 'refresh_resource' &&
        (r.kind === 'at_will' || r.kind === 'recharge' || r.kind === 'villain_actions')
      ) {
        ctx.addIssue({
          code: 'custom',
          path: ['triggers', i, 'operation', 'resourceId'],
          message: `refresh_resource cannot target a "${r.kind}" resource.`,
        })
      }
    }
  })
})
export type CreatureDefinitionV1 = z.infer<typeof CreatureDefinitionV1>
export type CreatureDefinitionInput = z.input<typeof CreatureDefinitionV1>

/** Alias used across the codebase: the current creature schema. */
export const CreatureSchemaV1 = CreatureDefinitionV1
