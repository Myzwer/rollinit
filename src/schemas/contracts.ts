import { z } from 'zod'
import { IsoTimestamp, Uuid, boundedInt } from './common.js'
import {
  CreatureIntelV1,
  JournalEntryV1,
  NicknameEventV1,
  PrivateNoteV1,
  SuggestionV1,
} from './collab.js'
import { LiveStateV1 } from './live-state.js'
import { PublicProjectionV1, SeatProjectionV1 } from './projection.js'

/**
 * Snapshot + realtime contract shared by the real (Supabase) adapters and the mock adapters.
 *
 * Model: the server commits a new version atomically; clients learn that something changed
 * from a tiny SIGNAL (encounterId + version, no payload data) and then REFETCH the latest
 * authorized snapshot. Clients ignore any snapshot whose version is not newer than what they
 * hold. On reconnect, tab wake or focus they refetch; they never replay missed events.
 * There are no per-second timer messages: elapsed time is derived locally from the
 * authoritative turn start / pause timestamps.
 *
 * Transport (Gate 0, pending verification against a real Supabase stack, see docs/CONTRACTS.md):
 * prefer Realtime Postgres Changes on the sanitized projection table, treated purely as a signal.
 * Private Broadcast is the fallback. The signal payload is never trusted as data.
 */

// ---- Snapshots -------------------------------------------------------------------------------

/** DM (owner) snapshot: private authoritative state plus seat status. */
export const DmSnapshot = z.strictObject({
  role: z.literal('dm'),
  encounterId: Uuid,
  version: boundedInt(1, 1_000_000_000),
  state: LiveStateV1,
  seats: z
    .array(
      z.strictObject({
        participantId: Uuid,
        claimed: z.boolean(),
        suggestionsOptOut: z.boolean(),
      }),
    )
    .max(12),
  /** Shared collaboration data, available to the DM only through an intentional "intel peek". */
  collab: z
    .strictObject({
      nicknameEvents: z.array(NicknameEventV1).max(2000),
      intel: z.array(CreatureIntelV1).max(200),
      journal: z.array(JournalEntryV1).max(2000),
    })
    .optional(),
})
export type DmSnapshot = z.infer<typeof DmSnapshot>

/** Player snapshot: allowlisted projections plus the caller's own collaboration data. */
export const PlayerSnapshot = z.strictObject({
  role: z.literal('player'),
  encounterId: Uuid,
  /** Version of the public projection (== committed encounter version). */
  version: boundedInt(1, 1_000_000_000),
  public: PublicProjectionV1,
  seat: SeatProjectionV1,
  collab: z.strictObject({
    nicknameEvents: z.array(NicknameEventV1).max(2000),
    intel: z.array(CreatureIntelV1).max(200),
    journal: z.array(JournalEntryV1).max(2000),
    /** The caller's own private note only. Never another participant's. */
    privateNote: PrivateNoteV1.nullable(),
    /** Suggestions where the caller is sender or recipient. */
    suggestions: z.array(SuggestionV1).max(100),
    /** The caller's own opt-out from receiving suggestions (persisted on their seat). */
    suggestionsOptOut: z.boolean(),
  }),
})
export type PlayerSnapshot = z.infer<typeof PlayerSnapshot>

export const EncounterSnapshot = z.discriminatedUnion('role', [DmSnapshot, PlayerSnapshot])
export type EncounterSnapshot = z.infer<typeof EncounterSnapshot>

// ---- Realtime --------------------------------------------------------------------------------

export const REALTIME_SCOPES = ['projection', 'collab', 'seats'] as const
export const RealtimeSignal = z.strictObject({
  encounterId: Uuid,
  scope: z.enum(REALTIME_SCOPES),
  /** Committed version for `projection`; informational only for `collab` and `seats`. */
  version: boundedInt(0, 1_000_000_000),
})
export type RealtimeSignal = z.infer<typeof RealtimeSignal>

/** Connection status shown to the user. No offline commands, queue or reconciliation exist. */
export const ConnectionStatus = z.enum([
  'connecting',
  'live', // subscribed and current
  'reconnecting', // retrying; data may be stale; writes blocked
  'offline', // no network; read-only references only
  'backend_unavailable', // reachable network but readiness check failed (e.g. paused project)
])
export type ConnectionStatus = z.infer<typeof ConnectionStatus>

export const HealthResponse = z.strictObject({
  status: z.enum(['ok', 'degraded', 'unavailable']),
  checkedAt: IsoTimestamp,
  database: z.enum(['ok', 'unreachable', 'unknown']),
  /** Plain guidance for the owner. Never asserts an exact cause or restore time. */
  guidance: z.string().max(400).optional(),
})
export type HealthResponse = z.infer<typeof HealthResponse>
