import { z } from 'zod'

/**
 * Shared primitives. Everything in src/schemas is isomorphic: it is imported by the browser
 * bundle, by privileged api/** functions and by tests. Use relative imports only.
 */

/** Version of the shared contract bundle (creature, state, projection, commands). */
export const CONTRACT_VERSION = 1 as const

/** Every persisted/transmitted document carries an explicit schemaVersion. */
export const SchemaVersion1 = z.literal(1)

/** Server-authored UTC instant. Clients never supply authoritative timestamps. */
export const IsoTimestamp = z.iso.datetime()
export type IsoTimestamp = z.infer<typeof IsoTimestamp>

/** Opaque internal identifier (never shown to players unless explicitly projected). */
export const Uuid = z.uuid()
export type Uuid = z.infer<typeof Uuid>

/**
 * Stable, human-authored identifier inside a creature definition (ability / resource / trigger).
 * Executable links (cost, trigger, synergy) must reference these ids, never display names.
 */
export const StableId = z
  .string()
  .regex(
    /^[a-z][a-z0-9_-]{0,62}[a-z0-9]$/,
    'Use lowercase letters, digits, "-" or "_" (2-64 chars).',
  )

/**
 * Public, random, non-sequential identifier for a targetable combatant. Stable for the
 * lifetime of an encounter; must not expose hidden counts or ordering.
 */
export const PublicId = z
  .string()
  .regex(/^[A-Za-z0-9_-]{12,32}$/, 'Public ids are 12-32 url-safe characters.')

/** Bounded free text helpers. Every string crossing a trust boundary has a maximum. */
export const shortText = z.string().trim().min(1).max(120)
export const optionalShortText = z.string().trim().max(120)
export const mediumText = z.string().trim().min(1).max(600)
export const longText = z.string().trim().min(1).max(8000)
export const fullText = z.string().max(20000)

/** Official 2024 damage types. Unknown/legacy types are not silently accepted. */
export const DAMAGE_TYPES = [
  'acid',
  'bludgeoning',
  'cold',
  'fire',
  'force',
  'lightning',
  'necrotic',
  'piercing',
  'poison',
  'psychic',
  'radiant',
  'slashing',
  'thunder',
] as const
export const DamageType = z.enum(DAMAGE_TYPES)
export type DamageType = z.infer<typeof DamageType>

export const ABILITY_KEYS = ['str', 'dex', 'con', 'int', 'wis', 'cha'] as const
export const AbilityKey = z.enum(ABILITY_KEYS)
export type AbilityKey = z.infer<typeof AbilityKey>

/** Encounter lifecycle. `prepared` lives in prepared_encounters; the rest in encounters. */
export const ENCOUNTER_STATUSES = ['lobby', 'active', 'paused', 'completed', 'abandoned'] as const
export const EncounterStatus = z.enum(ENCOUNTER_STATUSES)
export type EncounterStatus = z.infer<typeof EncounterStatus>

/** Explicit allowed lifecycle transitions. Enforced in the reducer and again in SQL. */
export const LIFECYCLE_TRANSITIONS: Record<EncounterStatus, readonly EncounterStatus[]> = {
  lobby: ['lobby', 'active', 'abandoned'],
  active: ['active', 'paused', 'completed', 'abandoned'],
  paused: ['paused', 'active', 'completed', 'abandoned'],
  completed: ['completed'],
  abandoned: ['abandoned'],
}

export const Allegiance = z.enum(['enemy', 'ally'])
export type Allegiance = z.infer<typeof Allegiance>

export const Visibility = z.enum(['visible', 'hidden'])
export type Visibility = z.infer<typeof Visibility>

export const Actor = z.enum(['dm', 'player', 'system'])
export type Actor = z.infer<typeof Actor>

/** Integer in [min, max] helper used for bounded mechanical numbers. */
export const boundedInt = (min: number, max: number) => z.int().min(min).max(max)
