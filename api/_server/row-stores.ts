import type { CollabRpc, CollabStore, IntelRow } from '../collab/_collab.js'
import type { JoinStore } from '../join/_join.js'
import { eq, type ServiceDb } from './service-db.js'

/** JoinStore over the service-role-only join RPCs (rate limited, hash-compared in SQL). */
export class ServiceJoinStore implements JoinStore {
  constructor(private readonly db: ServiceDb) {}

  lookupLobby(userId: string, codeHash: string): Promise<unknown> {
    return this.db.rpc('lookup_lobby', { p_user_id: userId, p_code_hash: codeHash })
  }

  claimSeat(
    userId: string,
    encounterId: string,
    codeHash: string,
    participantId: string,
  ): Promise<unknown> {
    return this.db.rpc('claim_seat', {
      p_user_id: userId,
      p_encounter_id: encounterId,
      p_code_hash: codeHash,
      p_participant_id: participantId,
    })
  }
}

const BASE = ['p_user_id', 'p_encounter_id', 'p_command_id', 'p_payload_hash'] as const

/** Named parameters of each collaboration RPC, in the positional order `_collab.ts` supplies. */
const RPC_PARAMS: Record<CollabRpc, readonly string[]> = {
  collab_set_nickname: [...BASE, 'p_creature_public_id', 'p_nickname'],
  collab_update_intel: [...BASE, 'p_creature_public_id', 'p_expected_rev', 'p_data'],
  collab_add_journal: [...BASE, 'p_creature_public_id', 'p_text'],
  collab_save_note: [...BASE, 'p_text'],
  collab_upsert_suggestion: [...BASE, 'p_recipient_participant_id', 'p_target_round', 'p_text'],
  collab_dismiss_suggestion: [...BASE, 'p_suggestion_id'],
  collab_dismiss_all_suggestions: [...BASE],
  collab_set_suggestions_opt_out: [...BASE, 'p_opt_out'],
}

/**
 * CollabStore over ServiceDb. Function names come from a closed union and are never built from
 * request input; the RPCs re-check membership, lifecycle, unlock and target on every call.
 */
export class ServiceCollabStore implements CollabStore {
  constructor(
    private readonly db: ServiceDb,
    private readonly clock: () => number = Date.now,
  ) {}

  async publicProjection(encounterId: string): Promise<unknown | null> {
    const enc = await this.db.select('encounters', {
      id: eq(encounterId),
      select: 'id,expires_at,keep',
    })
    const e = enc[0]
    if (!e) return null
    if (e.expires_at && e.keep !== true && Date.parse(String(e.expires_at)) <= this.clock()) {
      return null
    }
    const rows = await this.db.select('encounter_projections', {
      encounter_id: eq(encounterId),
      audience: eq('public'),
      select: 'projection',
    })
    return rows[0]?.projection ?? null
  }

  async intelRow(encounterId: string, creaturePublicId: string): Promise<IntelRow | null> {
    const rows = await this.db.select('encounter_creature_intel', {
      encounter_id: eq(encounterId),
      creature_public_id: eq(creaturePublicId),
      select: 'data,rev',
    })
    const r = rows[0]
    return r ? { data: r.data, rev: Number(r.rev) } : null
  }

  async rpc(name: CollabRpc, args: unknown[]): Promise<unknown> {
    const params = RPC_PARAMS[name]
    if (!params || args.length !== params.length) throw new Error('Invalid collab RPC call.')
    return this.db.rpc(name, Object.fromEntries(params.map((p, i) => [p, args[i]])))
  }
}
