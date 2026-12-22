import { randomUUID } from 'node:crypto'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { processCollabCommand } from '../../api/collab/_collab'
import { SqlCollabStore } from '../../api/collab/_sql-store'
import { processJoinClaim, processJoinLookup } from '../../api/join/_join'
import { SqlJoinStore } from '../../api/join/_sql-store'
import type { SqlExecutor } from '../../api/_lib/sql-store'
import { skirmishRound1, skirmishRound2 } from '../../src/fixtures/states'
import {
  claimAs,
  makeOwner,
  seedLobby,
  seedState,
  startTestDb,
  type TestDb,
} from './support/harness'

/**
 * The player API modules end-to-end against the real migrations: verified user -> processor ->
 * SQL store (service_role) -> RPC. Mechanical rules live in SQL; these tests prove the server
 * code wires them correctly and never widens what a player can do.
 */
let db: TestDb
let ownerId: string
let collab: SqlCollabStore
let join: SqlJoinStore

beforeAll(async () => {
  db = await startTestDb()
  ownerId = await makeOwner(db)
  const exec: SqlExecutor = { query: (text, params) => db.svc((c) => c.query(text, params)) }
  collab = new SqlCollabStore(exec)
  join = new SqlJoinStore(exec)
})
afterAll(async () => {
  await db?.stop()
})

const send = (
  userId: string | null,
  encounterId: string,
  command: unknown,
  commandId = randomUUID(),
) => processCollabCommand(collab, userId, { commandId, encounterId, command })

async function seated(template = skirmishRound2) {
  const enc = await seedState(db, ownerId, template)
  const [p1, p2] = enc.state.participants
  const u1 = await claimAs(db, enc, p1!.id)
  const u2 = await claimAs(db, enc, p2!.id)
  const visible = enc.state.creatures.find((c) => c.visibility === 'visible')!.publicId
  const hidden = enc.state.creatures.find((c) => c.visibility === 'hidden')!.publicId
  return { enc, u1, u2, p1: p1!.id, p2: p2!.id, visible, hidden }
}

describe('join API over SQL', () => {
  it('looks up names only and claims a seat; the raw code never reaches SQL', async () => {
    const lobby = await seedLobby(db, ownerId)
    const user = await db.newUser({ anonymous: true })
    const found = await processJoinLookup(join, user, { code: lobby.code })
    expect(found).toMatchObject({
      ok: true,
      result: { encounterId: lobby.encounterId, status: 'lobby' },
    })
    const text = JSON.stringify(found)
    for (const c of lobby.state.creatures) expect(text).not.toContain(c.publicId)

    const seat = lobby.state.participants[0]!.id
    expect(await processJoinClaim(join, user, { code: lobby.code, participantId: seat })).toEqual({
      ok: true,
      result: { encounterId: lobby.encounterId, participantId: seat },
    })
    const other = await db.newUser({ anonymous: true })
    expect(
      await processJoinClaim(join, other, { code: lobby.code, participantId: seat }),
    ).toMatchObject({
      ok: false,
      error: { code: 'seat_taken' },
    })
  })

  it('a wrong code is the same generic failure', async () => {
    const user = await db.newUser({ anonymous: true })
    expect(await processJoinLookup(join, user, { code: 'WRONGCODE123' })).toMatchObject({
      ok: false,
      error: { code: 'invite_invalid' },
    })
  })
})

describe('collaboration API over SQL', () => {
  it('round 1 locks shared edits but private notes work', async () => {
    const { enc, u1, visible } = await seated(skirmishRound1)
    expect(
      await send(u1, enc.encounterId, {
        kind: 'nickname.set',
        creaturePublicId: visible,
        nickname: 'Lorem',
      }),
    ).toMatchObject({ ok: false, error: { code: 'collaboration_locked' } })
    expect(
      await send(u1, enc.encounterId, { kind: 'notes.save', text: 'Lorem ipsum' }),
    ).toMatchObject({
      ok: true,
    })
  })

  it('round 2 attributes nicknames and journals to the verified seat; hidden targets read as missing', async () => {
    const { enc, u1, p1, visible, hidden } = await seated()
    expect(
      await send(u1, enc.encounterId, {
        kind: 'nickname.set',
        creaturePublicId: visible,
        nickname: 'Lorem',
      }),
    ).toMatchObject({ ok: true, result: { status: 'applied' } })
    const { rows } = await db.admin.query(
      'select participant_id, nickname from public.creature_nickname_events where encounter_id = $1',
      [enc.encounterId],
    )
    expect(rows).toEqual([{ participant_id: p1, nickname: 'Lorem' }])

    const hiddenRes = await send(u1, enc.encounterId, {
      kind: 'journal.add',
      creaturePublicId: hidden,
      text: 'Lorem ipsum',
    })
    const missingRes = await send(u1, enc.encounterId, {
      kind: 'journal.add',
      creaturePublicId: 'zzzzzzzzzzzzzzzz',
      text: 'Lorem ipsum',
    })
    expect(hiddenRes).toMatchObject({ ok: false, error: { code: 'target_not_found' } })
    expect(missingRes).toEqual(hiddenRes)
  })

  it('a repeated command id is a duplicate, not a second write', async () => {
    const { enc, u1, visible } = await seated()
    const commandId = randomUUID()
    const cmd = { kind: 'journal.add', creaturePublicId: visible, text: 'Lorem ipsum' }
    expect(await send(u1, enc.encounterId, cmd, commandId)).toMatchObject({
      ok: true,
      result: { status: 'applied' },
    })
    expect(await send(u1, enc.encounterId, cmd, commandId)).toMatchObject({
      ok: true,
      result: { status: 'duplicate' },
    })
    const { rows } = await db.admin.query(
      'select count(*)::int as n from public.creature_journal_entries where encounter_id = $1',
      [enc.encounterId],
    )
    expect(rows[0]!.n).toBe(1)
  })

  it('intel patches merge server-side and stale revisions are refused', async () => {
    const { enc, u1, u2, visible } = await seated()
    const patch = (expectedRev: number, p: Record<string, unknown>) => ({
      kind: 'intel.update',
      creaturePublicId: visible,
      expectedRev,
      patch: p,
    })
    expect(await send(u1, enc.encounterId, patch(0, { suspectedAc: '15?' }))).toMatchObject({
      ok: true,
    })
    expect(await send(u2, enc.encounterId, patch(1, { guessedHp: 'about 40' }))).toMatchObject({
      ok: true,
    })
    expect(await send(u1, enc.encounterId, patch(1, { suspectedAc: '16?' }))).toMatchObject({
      ok: false,
      error: { code: 'stale_revision' },
    })
    const row = await collab.intelRow(enc.encounterId, visible)
    expect(row).toMatchObject({ rev: 2, data: { suspectedAc: '15?', guessedHp: 'about 40' } })
  })

  it('a non-member cannot write, and an unauthenticated caller never reaches SQL', async () => {
    const { enc, visible } = await seated()
    const stranger = await db.newUser({ anonymous: true })
    const res = await send(stranger, enc.encounterId, {
      kind: 'journal.add',
      creaturePublicId: visible,
      text: 'Lorem ipsum',
    })
    expect(res.ok).toBe(false)
    expect(await send(null, enc.encounterId, { kind: 'notes.save', text: 'x' })).toMatchObject({
      ok: false,
      error: { code: 'unauthenticated' },
    })
  })

  it('suggestions target the recipient’s upcoming turn, computed on the server', async () => {
    const { enc, u2, p1 } = await seated()
    // Round 2, Character One is acting, so the upcoming turn is round 3.
    expect(
      await send(u2, enc.encounterId, {
        kind: 'suggestion.upsert',
        recipientParticipantId: p1,
        text: 'Lorem ipsum dolor',
      }),
    ).toMatchObject({ ok: true })
    const { rows } = await db.admin.query(
      'select target_round from public.encounter_turn_suggestions where encounter_id = $1',
      [enc.encounterId],
    )
    expect(rows).toEqual([{ target_round: 3 }])
  })
})
