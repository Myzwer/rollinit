import type { Actor, IsoTimestamp } from '../schemas/common'
import type { Command } from '../schemas/commands'
import type { ApiError } from '../schemas/errors'
import type { LiveStateV1 } from '../schemas/live-state'
import type { PublicProjectionV1, SeatProjectionV1 } from '../schemas/projection'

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
  /** Deterministic id source supplied by the server (random in production, seeded in tests). */
  newId: () => string
  /** Random, non-sequential public id source (12-32 url-safe characters). */
  newPublicId: () => string
  /** Looks up an owner-library definition for `creature.add`; the server enforces ownership. */
  loadCreatureDefinition?: (creatureRecordId: string) => unknown
}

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
