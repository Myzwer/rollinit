import { ERROR_CODES, type ErrorCode } from '../../src/schemas/errors.js'
import { LiveStateV1 } from '../../src/schemas/live-state.js'
import type {
  ActorAccess,
  CommitInput,
  CommitOutcome,
  EncounterRecord,
  EncounterStore,
  StoredReceipt,
} from '../_lib/ports.js'
import { eq, inList, isNull, type ServiceDb } from './service-db.js'

/**
 * EncounterStore over the privileged ServiceDb port: lazy expiry filter, owner + app_owner check,
 * durable receipts and the atomic CAS commit RPC. Stored state is re-validated on read so a
 * corrupt row can never reach the reducer.
 */

function notExpired(row: Record<string, unknown>, nowMs: number): boolean {
  if (row.expires_at === null || row.expires_at === undefined) return true
  if (row.keep === true) return true
  return Date.parse(String(row.expires_at)) > nowMs
}

export class ServiceEncounterStore implements EncounterStore {
  constructor(
    private readonly db: ServiceDb,
    private readonly clock: () => number = Date.now,
  ) {}

  private async encounterRow(encounterId: string, columns: string) {
    const rows = await this.db.select('encounters', {
      id: eq(encounterId),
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

  async isOwner(userId: string): Promise<boolean> {
    const rows = await this.db.select('app_owner', { user_id: eq(userId), select: 'user_id' })
    return rows.length > 0
  }

  async resolveActor(encounterId: string, userId: string): Promise<ActorAccess | null> {
    const row = await this.encounterRow(encounterId, 'id,owner_id')
    if (!row) return null
    if (row.owner_id === userId && (await this.isOwner(userId))) return { role: 'dm' }
    const seats = await this.db.select('encounter_participants', {
      encounter_id: eq(encounterId),
      user_id: eq(userId),
      select: 'id',
    })
    const pid = seats[0]?.id
    return typeof pid === 'string' ? { role: 'player', participantId: pid } : null
  }

  async findReceipt(encounterId: string, commandId: string): Promise<StoredReceipt | null> {
    const rows = await this.db.select('encounter_command_receipts', {
      encounter_id: eq(encounterId),
      command_id: eq(commandId),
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
    const r = (await this.db.rpc('commit_encounter_command', {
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
      p_effects: input.effects ?? null,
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
    const rows = await this.db.select('creatures', {
      id: eq(recordId),
      owner_id: eq(ownerId),
      deleted_at: isNull,
      select: 'definition',
    })
    return rows[0]?.definition
  }

  /** Confirmed nickname events for the given (currently public) creatures, for recap stats. */
  async nameChangeCount(
    encounterId: string,
    creaturePublicIds: readonly string[],
  ): Promise<number> {
    if (creaturePublicIds.length === 0) return 0
    const rows = await this.db.select('creature_nickname_events', {
      encounter_id: eq(encounterId),
      creature_public_id: inList(creaturePublicIds),
      select: 'id',
    })
    return rows.length
  }

  /** Cheap reachability check for /api/health (service-role read of one row). */
  async ping(): Promise<boolean> {
    await this.db.select('app_owner', { select: 'user_id', limit: '1' })
    return true
  }
}
