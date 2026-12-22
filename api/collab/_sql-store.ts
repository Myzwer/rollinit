import type { SqlExecutor } from '../_lib/sql-store'
import type { CollabRpc, CollabStore, IntelRow } from './_collab'

const RPC_ARITY: Record<CollabRpc, number> = {
  collab_set_nickname: 6,
  collab_update_intel: 7,
  collab_add_journal: 6,
  collab_save_note: 5,
  collab_upsert_suggestion: 7,
  collab_dismiss_suggestion: 5,
  collab_dismiss_all_suggestions: 4,
  collab_set_suggestions_opt_out: 5,
}

/**
 * CollabStore over the privileged SQL surface. The executor MUST run as service_role; the
 * migrations deny these functions and tables to anon/authenticated, so player credentials fail
 * closed. Function names come from a closed union and are never built from request input.
 */
export class SqlCollabStore implements CollabStore {
  constructor(private readonly db: SqlExecutor) {}

  async publicProjection(encounterId: string): Promise<unknown | null> {
    const { rows } = await this.db.query(
      `select p.projection
         from public.encounter_projections p
         join public.encounters e on e.id = p.encounter_id
        where p.encounter_id = $1 and p.audience = 'public'
          and (e.expires_at is null or e.keep or e.expires_at > now())`,
      [encounterId],
    )
    return rows[0]?.projection ?? null
  }

  async intelRow(encounterId: string, creaturePublicId: string): Promise<IntelRow | null> {
    const { rows } = await this.db.query(
      `select data, rev from public.encounter_creature_intel
        where encounter_id = $1 and creature_public_id = $2`,
      [encounterId, creaturePublicId],
    )
    const r = rows[0]
    return r ? { data: r.data, rev: Number(r.rev) } : null
  }

  async rpc(name: CollabRpc, args: unknown[]): Promise<unknown> {
    const arity = RPC_ARITY[name]
    if (arity === undefined || args.length !== arity) throw new Error('Invalid collab RPC call.')
    const placeholders = args.map((_, i) => `$${i + 1}`).join(', ')
    const { rows } = await this.db.query(
      `select public.${name}(${placeholders}) as r`,
      args.map((a) => (a !== null && typeof a === 'object' ? JSON.stringify(a) : a)),
    )
    return rows[0]?.r ?? null
  }
}
