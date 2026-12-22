import { ERROR_CODES, type ErrorCode } from '../../src/schemas/errors'
import { LiveStateV1 } from '../../src/schemas/live-state'
import type {
  ActorAccess,
  CommitInput,
  CommitOutcome,
  EncounterRecord,
  EncounterStore,
  StoredReceipt,
} from '../_lib/ports'
import type { RestClient } from './rest'

/**
 * EncounterStore over Supabase PostgREST with the service-role key (same semantics as
 * SqlEncounterStore: expiry filter, owner + app_owner check, durable receipts, CAS commit RPC).
 * Stored state is re-validated on read so a corrupt row can never reach the reducer.
 */

const enc = (v: string) => `eq.${v}`

function notExpired(row: Record<string, unknown>, nowMs: number): boolean {
  if (row.expires_at === null || row.expires_at === undefined) return true
  if (row.keep === true) return true
  return Date.parse(String(row.expires_at)) > nowMs
}

export class RestEncounterStore implements EncounterStore {
  constructor(
    private readonly rest: RestClient,
    private readonly clock: () => number = Date.now,
  ) {}

  private async encounterRow(encounterId: string, columns: string) {
    const rows = await this.rest.select('encounters', {
      id: enc(encounterId),
      select: `${columns},expires_at,keep`,
    })
    const row = rows[0]
    return row && notExpired(row, this.clock()) ? row : null
  }

  async load(encounterId: string): Promise<EncounterRecord | null> {
    const row = await this.encounterRow(encounterId, 'id,owner_id,status,version,state')
    if (!row) return null
    const state = LiveStateV1.safeParse(row.state)
    if (!state.success) throw new Error('Stored encounter state failed validation.')
    return {
      id: String(row.id),
      ownerId: String(row.owner_id),
      status: state.data.status,
      version: Number(row.version),
      state: state.data,
    }
  }

  async resolveActor(encounterId: string, userId: string): Promise<ActorAccess | null> {
    const row = await this.encounterRow(encounterId, 'id,owner_id')
    if (!row) return null
    if (row.owner_id === userId) {
      const owner = await this.rest.select('app_owner', { user_id: enc(userId), select: 'user_id' })
      if (owner.length > 0) return { role: 'dm' }
    }
    const seats = await this.rest.select('encounter_participants', {
      encounter_id: enc(encounterId),
      user_id: enc(userId),
      select: 'id',
    })
    const pid = seats[0]?.id
    return typeof pid === 'string' ? { role: 'player', participantId: pid } : null
  }

  async findReceipt(encounterId: string, commandId: string): Promise<StoredReceipt | null> {
    const rows = await this.rest.select('encounter_command_receipts', {
      encounter_id: enc(encounterId),
      command_id: enc(commandId),
      select: 'actor_id,payload_hash,kind,outcome,resulting_version,result',
    })
    const r = rows[0]
    if (!r) return null
    const result = r.result as Record<string, unknown> | null
    return {
      actorId: String(r.actor_id),
      payloadHash: String(r.payload_hash),
      kind: String(r.kind),
      outcome: r.outcome === 'stale_noop' ? 'stale_noop' : 'applied',
      version: Number(r.resulting_version),
      ...(result && Object.keys(result).length ? { result } : {}),
    }
  }

  async commit(input: CommitInput): Promise<CommitOutcome> {
    const r = (await this.rest.rpc('commit_encounter_command', {
      p_encounter_id: input.encounterId,
      p_command_id: input.commandId,
      p_actor_id: input.actorId,
      p_actor_role: input.actorRole,
      p_kind: input.kind,
      p_payload_hash: input.payloadHash,
      p_expected_version: input.expectedVersion,
      p_expected_turn_occurrence: input.expectedTurnOccurrence,
      p_outcome: input.outcome,
      p_new_state: input.newState,
      p_new_status: input.newStatus,
      p_projections: input.projections,
      p_result: input.result,
    })) as Record<string, unknown> | null
    if (!r || typeof r !== 'object') return { ok: false, code: 'internal' }
    if (r.ok === true) {
      const result = r.result as Record<string, unknown> | null | undefined
      return {
        ok: true,
        status: r.status as 'applied' | 'duplicate' | 'stale_noop',
        version: Number(r.version),
        ...(result && Object.keys(result).length ? { result } : {}),
      }
    }
    const code: ErrorCode =
      typeof r.code === 'string' && r.code in ERROR_CODES ? (r.code as ErrorCode) : 'internal'
    return {
      ok: false,
      code,
      ...(r.currentVersion !== undefined ? { currentVersion: Number(r.currentVersion) } : {}),
    }
  }

  /** Owner-scoped, non-deleted library definition for `creature.add` (raw; the engine validates). */
  async loadLibraryDefinition(ownerId: string, recordId: string): Promise<unknown> {
    const rows = await this.rest.select('creatures', {
      id: enc(recordId),
      owner_id: enc(ownerId),
      deleted_at: 'is.null',
      select: 'definition',
    })
    return rows[0]?.definition
  }

  /** Cheap reachability check for /api/health (service-role read of one row). */
  async ping(): Promise<boolean> {
    await this.rest.select('app_settings', { select: 'owner_id', limit: '1' })
    return true
  }
}
