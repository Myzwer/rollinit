import { z } from 'zod'
import {
  Allegiance,
  EncounterStatus,
  IsoTimestamp,
  PublicId,
  SchemaVersion1,
  Uuid,
  boundedInt,
  shortText,
} from './common.js'

/**
 * Player projections: strict ALLOWLIST documents derived from the private live state.
 * Every object is `strictObject`: an unexpected key fails validation, so a field added to the
 * private state can never reach a player by accident. These are the ONLY mechanical documents
 * a player client may read (no raw state, no creature definitions, no ledger, no prompts).
 *
 * Two audiences are stored in encounter_projections:
 *  - audience "public": identical for every authorized member of the encounter.
 *  - audience "<participantId>": that seat only (own initiative, own turn flags, own damage receipts).
 *
 * Hidden combatants never appear in any projection (no ids, counts, ordering gaps or stats).
 * Max HP and current HP are never present; `confirmedDamage` sums effective damage taken and is
 * independent of overkill so it cannot reveal a max-HP cap.
 */

export const PublicCreature = z.strictObject({
  publicId: PublicId,
  /** Public label; the shared nickname is merged client-side from collaboration tables. */
  label: shortText,
  allegiance: Allegiance,
  /** Cumulative confirmed effective damage (not HP, not max-HP-capped). */
  confirmedDamage: boundedInt(0, 10_000_000),
  defeated: z.boolean(),
  /** Visible and already revealed to players: damage can be submitted against it. */
  targetable: z.boolean(),
})
export type PublicCreature = z.infer<typeof PublicCreature>

/** One revealed entry in the initiative order. Hidden creatures are never listed. */
export const PublicOrderEntry = z.discriminatedUnion('kind', [
  z.strictObject({
    kind: z.literal('participant'),
    entryId: Uuid,
    participantId: Uuid,
    initiative: boundedInt(-20, 100),
  }),
  z.strictObject({
    kind: z.literal('creatures'),
    entryId: Uuid,
    /** Visible members only. */
    creaturePublicIds: z.array(PublicId).min(1).max(50),
    initiative: boundedInt(-20, 100),
  }),
])
export type PublicOrderEntry = z.infer<typeof PublicOrderEntry>

export const PublicTurn = z.strictObject({
  occurrenceId: Uuid,
  round: boundedInt(1, 1000),
  startedAt: IsoTimestamp,
  pausedAt: IsoTimestamp.nullable(),
  accumulatedPauseMs: boundedInt(0, 1_000_000_000),
  /** Set when the turn ended and an interlude/transition is pending (timer must not restart). */
  endedAt: IsoTimestamp.nullable(),
  current: z.discriminatedUnion('kind', [
    z.strictObject({ kind: z.literal('participant'), participantId: Uuid }),
    z.strictObject({
      kind: z.literal('creatures'),
      creaturePublicIds: z.array(PublicId).min(1).max(50),
    }),
    /** A hidden/unrevealed creature acts: no identifying detail at all. */
    z.strictObject({ kind: z.literal('unrevealed') }),
  ]),
  /** True while a between-turn interlude is unresolved (no detail about what it is). */
  betweenTurns: z.boolean(),
})
export type PublicTurn = z.infer<typeof PublicTurn>

export const PublicRecap = z.strictObject({
  title: z.string().max(120),
  rounds: boundedInt(1, 1000),
  durationSeconds: boundedInt(0, 10_000_000).nullable(),
  totalPartyDamage: boundedInt(0, 10_000_000),
  /** Each metric is present only when reliably attributable; ties list every tied participant. */
  mostDamage: z
    .strictObject({
      participantIds: z.array(Uuid).min(1).max(12),
      amount: boundedInt(0, 10_000_000),
    })
    .nullable(),
  largestHit: z
    .strictObject({
      participantIds: z.array(Uuid).min(1).max(12),
      amount: boundedInt(0, 10_000_000),
    })
    .nullable(),
  nameChanges: boundedInt(0, 100000).nullable(),
  enemiesDefeated: boundedInt(0, 100).nullable(),
  /** Optional DM award; omitted entirely when not assigned. */
  mark: z.strictObject({ participantId: Uuid, creaturePublicId: PublicId.optional() }).nullable(),
})
export type PublicRecap = z.infer<typeof PublicRecap>

export const PublicProjectionV1 = z.strictObject({
  schemaVersion: SchemaVersion1,
  audience: z.literal('public'),
  encounterId: Uuid,
  /** Equals encounters.version at commit time. Clients ignore older versions. */
  version: boundedInt(1, 1_000_000_000),
  status: EncounterStatus,
  name: shortText,
  round: boundedInt(0, 1000),
  /** hidden: lobby. progressive: round 1, only already-revealed entries. full: round 2+ visible order. */
  orderMode: z.enum(['hidden', 'progressive', 'full']),
  order: z.array(PublicOrderEntry).max(80),
  turn: PublicTurn.nullable(),
  /** Lobby roster: names only. No claim state, no initiative, no creature info. */
  participants: z
    .array(z.strictObject({ id: Uuid, displayName: shortText, kind: z.enum(['pc', 'temp_pc']) }))
    .max(12),
  creatures: z.array(PublicCreature).max(80),
  features: z.strictObject({
    collaborationUnlocked: z.boolean(),
    suggestionsEnabled: z.boolean(),
    recapEnabled: z.boolean(),
    playerTimer: z.enum(['elapsed', 'off']),
  }),
  recap: PublicRecap.nullable(),
})
export type PublicProjectionV1 = z.infer<typeof PublicProjectionV1>

export const DamageSubmissionStatus = z.enum(['pending', 'confirmed', 'rejected'])

export const SeatProjectionV1 = z.strictObject({
  schemaVersion: SchemaVersion1,
  audience: z.literal('seat'),
  encounterId: Uuid,
  participantId: Uuid,
  version: boundedInt(1, 1_000_000_000),
  /** Own initiative only; others' totals are never in this document. */
  initiative: z.strictObject({ submitted: z.boolean(), value: boundedInt(-20, 100).nullable() }),
  isActive: z.boolean(),
  /** Truthful: this participant is literally the next turn taker (across monsters too). */
  isOnDeck: z.boolean(),
  /** True only on this participant's own active (not-yet-ended) turn. */
  canEndTurn: z.boolean(),
  /** Own recent damage submissions with neutral status only (last 20). */
  submissions: z
    .array(
      z.strictObject({
        commandId: Uuid,
        targetPublicId: PublicId,
        status: DamageSubmissionStatus,
        at: IsoTimestamp,
      }),
    )
    .max(20),
})
export type SeatProjectionV1 = z.infer<typeof SeatProjectionV1>

export const ProjectionDocument = z.discriminatedUnion('audience', [
  PublicProjectionV1,
  SeatProjectionV1,
])
export type ProjectionDocument = z.infer<typeof ProjectionDocument>

/**
 * Key names that must never appear anywhere in a projection (defence in depth on top of the
 * strict schemas; also mirrored by the SQL guard in the commit RPC).
 */
export const FORBIDDEN_PROJECTION_KEYS = [
  'dmLabel',
  'hp',
  'maxHp',
  'definitions',
  'definitionKey',
  'ledger',
  'prompts',
  'resources',
  'abilityUses',
  'concentration',
  'defenses',
  'visibility',
  'userId',
  'user_id',
  'creatureId',
  'slotId',
] as const
