import type { LiveStateV1 } from '../../src/schemas/live-state.js'
import type {
  ActorAccess,
  CommitInput,
  CommitOutcome,
  EncounterRecord,
  EncounterStore,
  StoredReceipt,
} from './ports.js'

/**
 * In-memory EncounterStore for fast unit tests and local mock-server use. It mirrors the SQL
 * contract (CAS, durable receipts, stale no-ops, command-id reuse) but is NOT a security
 * boundary; the real guarantees are proven against PostgreSQL in supabase/tests.
 */
export class MemoryEncounterStore implements EncounterStore {
  private readonly records = new Map<string, EncounterRecord>()
  private readonly seats = new Map<string, Map<string, string>>() // encounterId -> userId -> participantId
  private readonly receipts = new Map<
    string,
    {
      actorId: string
      hash: string
      kind: string
      status: 'applied' | 'stale_noop'
      version: number
      result?: Record<string, unknown>
    }
  >()
  readonly commits: CommitInput[] = []

  seed(ownerId: string, state: LiveStateV1, version = 2): EncounterRecord {
    const rec: EncounterRecord = {
      id: state.encounterId,
      ownerId,
      status: state.status,
      version,
      state: structuredClone(state),
    }
    this.records.set(rec.id, rec)
    return rec
  }

  claim(encounterId: string, userId: string, participantId: string): void {
    const m = this.seats.get(encounterId) ?? new Map<string, string>()
    m.set(userId, participantId)
    this.seats.set(encounterId, m)
  }

  async load(encounterId: string): Promise<EncounterRecord | null> {
    const r = this.records.get(encounterId)
    return r ? structuredClone(r) : null
  }

  async resolveActor(encounterId: string, userId: string): Promise<ActorAccess | null> {
    const r = this.records.get(encounterId)
    if (!r) return null
    if (r.ownerId === userId) return { role: 'dm' }
    const pid = this.seats.get(encounterId)?.get(userId)
    return pid ? { role: 'player', participantId: pid } : null
  }

  async findReceipt(encounterId: string, commandId: string): Promise<StoredReceipt | null> {
    const r = this.receipts.get(`${encounterId}:${commandId}`)
    if (!r) return null
    return {
      actorId: r.actorId,
      payloadHash: r.hash,
      kind: r.kind,
      outcome: r.status,
      version: r.version,
      ...(r.result ? { result: r.result } : {}),
    }
  }

  async commit(i: CommitInput): Promise<CommitOutcome> {
    const rec = this.records.get(i.encounterId)
    if (!rec) return { ok: false, code: 'target_not_found' }
    const key = `${i.encounterId}:${i.commandId}`
    const seen = this.receipts.get(key)
    if (seen) {
      if (seen.actorId !== i.actorId || seen.hash !== i.payloadHash || seen.kind !== i.kind)
        return { ok: false, code: 'command_id_reused' }
      return {
        ok: true,
        status: 'duplicate',
        version: seen.version,
        ...(seen.result ? { result: seen.result } : {}),
      }
    }
    if (i.outcome === 'stale_noop') {
      if (
        i.expectedTurnOccurrence === null ||
        rec.state.turn?.occurrenceId === i.expectedTurnOccurrence
      ) {
        return { ok: false, code: 'version_conflict', currentVersion: rec.version }
      }
      this.receipts.set(key, {
        actorId: i.actorId,
        hash: i.payloadHash,
        kind: i.kind,
        status: 'stale_noop',
        version: rec.version,
      })
      return { ok: true, status: 'stale_noop', version: rec.version }
    }
    if (rec.version !== i.expectedVersion)
      return { ok: false, code: 'version_conflict', currentVersion: rec.version }
    if (!i.newState || !i.newStatus) return { ok: false, code: 'invalid_command' }
    rec.state = structuredClone(i.newState)
    rec.status = i.newStatus
    rec.version += 1
    this.commits.push(i)
    const result = i.result ?? undefined
    this.receipts.set(key, {
      actorId: i.actorId,
      hash: i.payloadHash,
      kind: i.kind,
      status: 'applied',
      version: rec.version,
      ...(result ? { result } : {}),
    })
    return { ok: true, status: 'applied', version: rec.version, ...(result ? { result } : {}) }
  }
}
