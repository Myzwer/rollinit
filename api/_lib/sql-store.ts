import { ERROR_CODES, type ErrorCode } from '../../src/schemas/errors'
import type { LiveStateV1 } from '../../src/schemas/live-state'
import type {
  ActorAccess,
  CommitInput,
  CommitOutcome,
  EncounterRecord,
  EncounterStore,
  StoredReceipt,
} from './ports'

/** Minimal executor so the store has no driver dependency (node-postgres pool, test client, ...). */
export interface SqlExecutor {
  // Driver rows are untyped JSON; each use below reads a known column.
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  query(text: string, params?: unknown[]): Promise<{ rows: Record<string, any>[] }>
}

/**
 * EncounterStore over the privileged SQL surface (service_role only). The executor MUST run as
 * service_role; the migrations deny these tables/functions to anon/authenticated, so an
 * executor with player credentials fails closed.
 */
export class SqlEncounterStore implements EncounterStore {
  constructor(private readonly db: SqlExecutor) {}

  async load(encounterId: string): Promise<EncounterRecord | null> {
    const { rows } = await this.db.query(
      `select id, owner_id, status, version, state
         from public.encounters
        where id = $1 and (expires_at is null or keep or expires_at > now())`,
      [encounterId],
    )
    const r = rows[0]
    if (!r) return null
    return {
      id: r.id,
      ownerId: r.owner_id,
      status: r.status,
      version: Number(r.version),
      state: r.state as LiveStateV1,
    }
  }

  async resolveActor(encounterId: string, userId: string): Promise<ActorAccess | null> {
    const { rows } = await this.db.query(
      `select (e.owner_id = $2 and exists (select 1 from public.app_owner o where o.user_id = $2)) as is_dm,
              (select p.id from public.encounter_participants p
                where p.encounter_id = e.id and p.user_id = $2) as participant_id
         from public.encounters e
        where e.id = $1 and (e.expires_at is null or e.keep or e.expires_at > now())`,
      [encounterId, userId],
    )
    const r = rows[0]
    if (!r) return null
    if (r.is_dm) return { role: 'dm' }
    if (r.participant_id) return { role: 'player', participantId: r.participant_id }
    return null
  }

  async findReceipt(encounterId: string, commandId: string): Promise<StoredReceipt | null> {
    const { rows } = await this.db.query(
      `select actor_id, payload_hash, kind, outcome, resulting_version, result
         from public.encounter_command_receipts where encounter_id = $1 and command_id = $2`,
      [encounterId, commandId],
    )
    const r = rows[0]
    if (!r) return null
    return {
      actorId: r.actor_id,
      payloadHash: r.payload_hash,
      kind: r.kind,
      outcome: r.outcome,
      version: Number(r.resulting_version),
      ...(r.result && Object.keys(r.result).length ? { result: r.result } : {}),
    }
  }

  async commit(input: CommitInput): Promise<CommitOutcome> {
    const { rows } = await this.db.query(
      `select public.commit_encounter_command($1, $2, $3, $4, $5, $6, $7, $8, $9, $10::jsonb, $11, $12::jsonb, $13::jsonb) as r`,
      [
        input.encounterId,
        input.commandId,
        input.actorId,
        input.actorRole,
        input.kind,
        input.payloadHash,
        input.expectedVersion,
        input.expectedTurnOccurrence,
        input.outcome,
        input.newState === null ? null : JSON.stringify(input.newState),
        input.newStatus,
        JSON.stringify(input.projections),
        input.result === null ? null : JSON.stringify(input.result),
      ],
    )
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const r = rows[0]?.r as Record<string, any> | undefined
    if (!r) return { ok: false, code: 'internal' }
    if (r.ok === true) {
      return {
        ok: true,
        status: r.status,
        version: Number(r.version),
        ...(r.result && Object.keys(r.result).length ? { result: r.result } : {}),
      }
    }
    const code: ErrorCode = r.code in ERROR_CODES ? r.code : 'internal'
    return {
      ok: false,
      code,
      ...(r.currentVersion !== undefined ? { currentVersion: Number(r.currentVersion) } : {}),
    }
  }
}
