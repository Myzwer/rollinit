import type { Actor, IsoTimestamp } from '../schemas/common.js'
import type { Command } from '../schemas/commands.js'
import type { ApiError } from '../schemas/errors.js'
import type { LiveStateV1 } from '../schemas/live-state.js'
import type { PublicProjectionV1, SeatProjectionV1 } from '../schemas/projection.js'

/**
 * Contract for the pure, framework- and database-independent engine (implemented in Phase 1).
 *
 *   reduce(state, command, context) -> { state', projections, data, events } | error
 *
 * The reducer never reads a clock, the network, randomness or AI. Everything non-deterministic
 * (actor, timestamp, ids, public ids, library snapshots) arrives through `ReducerContext`
 * supplied by the trusted server. Phase 0 ships only this contract; Phase 1 implements it.
 */

export interface TrustedActor {
  /** Auth user id verified by the server (never from the request body). */
  userId: string
  role: Exclude<Actor, 'system'>
  /** Present for players: the participant whose seat is claimed by `userId`. */
  participantId?: string
}

export interface ReducerContext {
  actor: TrustedActor
  /** Server-authored UTC instant for this command. */
  now: IsoTimestamp
  /** The version the new state will be committed as (projections embed it). */
  nextVersion: number
  /** The envelope command id (idempotency key). Ledger entries and receipts link to it. */
  commandId: string
  /** Deterministic id source supplied by the server (random in production, seeded in tests). */
  newId: () => string
  /** Random, non-sequential public id source (12-32 url-safe characters). */
  newPublicId: () => string
  /**
   * Owner-scoped library definitions the command references (`creature.add`), keyed by library
   * record id. Resolved by the server BEFORE the reducer runs; raw values the engine validates.
   */
  libraryDefinitions: Readonly<Record<string, unknown>>
  /** Confirmed collaboration history summary, resolved by the server when the recap needs it. */
  collab?: CollabSummary
}

export interface CollabSummary {
  /** Nickname change events for creatures that are visible now. */
  nameChangeCount: number
}

/** Everything the server pre-resolves for one command (database reads happen outside the reducer). */
export type ResolvedContext = Pick<ReducerContext, 'libraryDefinitions' | 'collab'>

/** Declarative domain events: for audit/diagnostics only. Never executed. */
export interface DomainEvent {
  type: string
  detail?: Record<string, string | number | boolean | null>
}

export interface ProjectionSet {
  public: PublicProjectionV1
  seats: SeatProjectionV1[]
}

export type ReducerOutcome =
  | {
      ok: true
      state: LiveStateV1
      projections: ProjectionSet
      /** Command-specific output (COMMAND_META[kind].output). */
      data?: Record<string, unknown>
      events: DomainEvent[]
    }
  | { ok: false; error: ApiError }

export type Reducer = (
  state: LiveStateV1,
  command: Command,
  context: ReducerContext,
) => ReducerOutcome
