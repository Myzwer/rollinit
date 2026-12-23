import { z } from 'zod'
import {
  DamageType,
  IsoTimestamp,
  PublicId,
  SchemaVersion1,
  Uuid,
  boundedInt,
  shortText,
} from './common.js'

/**
 * Collaborative player data. Intentionally independent of authoritative mechanics: guesses can
 * be completely wrong, are never verified or reset by the engine, and never write mechanical
 * state. Separate rows/tables (not part of the live-state document).
 */

export const COLLAB_TEXT_MAX = 600
export const JOURNAL_TEXT_MAX = 500
export const NICKNAME_MAX = 40
export const NOTE_MAX = 8000
export const SUGGESTION_MAX = 280

const guessText = z.string().trim().max(120)

export const DamageTypeGuess = z.enum(['unknown', 'normal', 'resistant', 'immune', 'vulnerable'])
export const TriState = z.enum(['unknown', 'yes', 'no'])

/** Shared, editable per-creature intelligence (one row per encounter + creature public id). */
export const CreatureIntelV1 = z.strictObject({
  schemaVersion: SchemaVersion1,
  encounterId: Uuid,
  creaturePublicId: PublicId,
  suspectedAc: guessText.optional(),
  suspectedRange: guessText.optional(),
  guessedHp: guessText.optional(),
  believedBloodied: TriState,
  believedReactionUsed: TriState,
  damageTypeGuesses: z.partialRecord(DamageType, DamageTypeGuess),
  observedTraits: z.string().trim().max(COLLAB_TEXT_MAX).optional(),
  /** Optimistic-concurrency counter for bounded/debounced last-write-wins edits. */
  rev: boundedInt(0, 1_000_000),
  updatedByParticipantId: Uuid,
  updatedAt: IsoTimestamp,
})
export type CreatureIntelV1 = z.infer<typeof CreatureIntelV1>

/** Patch accepted from a player. The server derives attribution/time and bumps rev. */
export const CreatureIntelPatch = z.strictObject({
  suspectedAc: guessText.nullable().optional(),
  suspectedRange: guessText.nullable().optional(),
  guessedHp: guessText.nullable().optional(),
  believedBloodied: TriState.optional(),
  believedReactionUsed: TriState.optional(),
  damageTypeGuesses: z.partialRecord(DamageType, DamageTypeGuess).optional(),
  observedTraits: z.string().trim().max(COLLAB_TEXT_MAX).nullable().optional(),
})

export const JournalEntryV1 = z.strictObject({
  id: Uuid,
  encounterId: Uuid,
  creaturePublicId: PublicId,
  participantId: Uuid,
  text: z.string().trim().min(1).max(JOURNAL_TEXT_MAX),
  createdAt: IsoTimestamp,
})
export type JournalEntryV1 = z.infer<typeof JournalEntryV1>

/** Shared nickname history. Current nickname = latest event per creature. DM label is untouched. */
export const NicknameEventV1 = z.strictObject({
  id: Uuid,
  encounterId: Uuid,
  creaturePublicId: PublicId,
  participantId: Uuid,
  nickname: z.string().trim().min(1).max(NICKNAME_MAX),
  createdAt: IsoTimestamp,
})
export type NicknameEventV1 = z.infer<typeof NicknameEventV1>

export const PrivateNoteV1 = z.strictObject({
  encounterId: Uuid,
  participantId: Uuid,
  text: z.string().max(NOTE_MAX),
  updatedAt: IsoTimestamp,
})
export type PrivateNoteV1 = z.infer<typeof PrivateNoteV1>

/**
 * Experimental action suggestion. At most one per (sender, recipient, targetRound); editable
 * until the recipient's upcoming turn starts; expires when that turn ends.
 */
export const SuggestionV1 = z.strictObject({
  id: Uuid,
  encounterId: Uuid,
  senderParticipantId: Uuid,
  recipientParticipantId: Uuid,
  /** Round containing the recipient's upcoming turn (server-computed, never client-supplied). */
  targetRound: boundedInt(1, 1000),
  text: z.string().trim().min(1).max(SUGGESTION_MAX),
  status: z.enum(['pending', 'delivered', 'dismissed', 'expired']),
  updatedAt: IsoTimestamp,
})
export type SuggestionV1 = z.infer<typeof SuggestionV1>

export const ParticipantSettings = z.strictObject({
  participantId: Uuid,
  displayName: shortText,
  /** Recipient opt-out from receiving suggestions. */
  suggestionsOptOut: z.boolean(),
})
