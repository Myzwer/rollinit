import type { SqlExecutor } from '../_lib/sql-store'
import type { JoinStore } from './_join'

/** JoinStore over the service-role-only join RPCs (rate limited, hash-compared in SQL). */
export class SqlJoinStore implements JoinStore {
  constructor(private readonly db: SqlExecutor) {}

  async lookupLobby(userId: string, codeHash: string): Promise<unknown> {
    const { rows } = await this.db.query('select public.lookup_lobby($1, $2) as r', [
      userId,
      codeHash,
    ])
    return rows[0]?.r ?? null
  }

  async claimSeat(
    userId: string,
    encounterId: string,
    codeHash: string,
    participantId: string,
  ): Promise<unknown> {
    const { rows } = await this.db.query('select public.claim_seat($1, $2, $3, $4) as r', [
      userId,
      encounterId,
      codeHash,
      participantId,
    ])
    return rows[0]?.r ?? null
  }
}
