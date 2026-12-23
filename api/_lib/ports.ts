import type { Reducer, ResolvedContext } from '../../src/domain/contract.js'
import type { Command } from '../../src/schemas/commands.js'
import type { EncounterStatus, IsoTimestamp } from '../../src/schemas/common.js'
import type { ErrorCode } from '../../src/schemas/errors.js'
import type { LiveStateV1 } from '../../src/schemas/live-state.js'

/**
 * Ports the command pipeline depends on. Production implements them with Supabase
 * (service-role RPCs + verified JWT); tests implement them in memory or against a real
 * throw-away Postgres. Nothing here is importable from the browser bundle.
 */

/** Server-verified identity. The ONLY source of "who is calling". */
export interface VerifiedIdentity {
  userId: string
  isAnonymous: boolean
}

export interface AuthVerifier {
  /** Verify the bearer token and return the identity, or null when missing/invalid. */
  verify(request: Request): Promise<VerifiedIdentity | null>
}

export interface EncounterRecord {
  id: string
  ownerId: string
  status: EncounterStatus
  version: number
  state: LiveStateV1
}

export interface ActorAccess {
  role: 'dm' | 'player'
  /** The seat held by the user (players). */
  participantId?: string
}

export interface CommitInput {
  encounterId: string
  commandId: string
  actorId: string
  actorRole: 'dm' | 'player'
  kind: string
  payloadHash: string
  expectedVersion: number
  expectedTurnOccurrence: string | null
  outcome: 'applied' | 'stale_noop'
  newState: LiveStateV1 | null
  newStatus: EncounterStatus | null
  projections: { audience: string; projection: unknown }[]
  result: Record<string, unknown> | null
  /** Same-transaction side effects on row data derived from (previous, next) state. */
  effects?: CommitEffects | null
}

/**
 * Turn-boundary transitions for player suggestions, applied atomically with the commit.
 * Computed by a pure function of the previous and next state (never from the request).
 */
export interface CommitEffects {
  suggestions: {
    /** Recipient's turn ended: pending/delivered suggestions up to `throughRound` expire. */
    expire: { participantId: string; throughRound: number }[]
    /** Recipient's turn started: pending suggestions for `round` are delivered. */
    deliver: { participantId: string; round: number }[]
    /** Encounter finished: every open suggestion expires. */
    expireAll: boolean
  }
}

export type CommitOutcome =
  | {
      ok: true
      status: 'applied' | 'duplicate' | 'stale_noop'
      version: number
      result?: Record<string, unknown>
    }
  | { ok: false; code: ErrorCode; currentVersion?: number }

export interface StoredReceipt {
  actorId: string
  payloadHash: string
  kind: string
  outcome: 'applied' | 'stale_noop'
  version: number
  result?: Record<string, unknown>
}

export interface EncounterStore {
  /** Durable idempotency record for (encounter, command), or null. */
  findReceipt(encounterId: string, commandId: string): Promise<StoredReceipt | null>
  load(encounterId: string): Promise<EncounterRecord | null>
  /** Resolve the caller's role in the encounter from trusted tables (never from the request). */
  resolveActor(encounterId: string, userId: string): Promise<ActorAccess | null>
  /** Atomic state + projections + receipt + version commit (CAS on expectedVersion). */
  commit(input: CommitInput): Promise<CommitOutcome>
}

export interface PipelineDeps {
  store: EncounterStore
  reducer: Reducer
  /**
   * Database lookups the reducer needs (it is pure and synchronous). Runs after authorization,
   * on every attempt, scoped by the trusted record and actor. Defaults to an empty context.
   */
  resolveContext?(input: {
    command: Command
    record: EncounterRecord
    access: ActorAccess
  }): Promise<ResolvedContext>
  /** Row side effects of a state transition (suggestion expiry/delivery). */
  commitEffects?(prev: LiveStateV1, next: LiveStateV1): CommitEffects | null
  now(): IsoTimestamp
  newId(): string
  newPublicId(): string
  /** Bounded optimistic-concurrency retries before returning a recoverable conflict. */
  maxCasAttempts?: number
}
