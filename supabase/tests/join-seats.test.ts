import { randomUUID } from 'node:crypto'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import {
  makeOwner,
  seedLobby,
  sha256,
  startTestDb,
  type SeededEncounter,
  type TestDb,
} from './support/harness'

let db: TestDb
let ownerId: string

beforeAll(async () => {
  db = await startTestDb()
  ownerId = await makeOwner(db)
})
afterAll(async () => {
  await db?.stop()
})

const lookup = (user: string, hash: string) => db.rpc('lookup_lobby', [user, hash])
const claim = (user: string, enc: SeededEncounter, pid: string, hash = enc.codeHash) =>
  db.rpc('claim_seat', [user, enc.encounterId, hash, pid])

describe('join lookup', () => {
  it('returns only minimal public lobby metadata for a valid code', async () => {
    const enc = await seedLobby(db, ownerId)
    const user = await db.newUser({ anonymous: true })
    const res = await lookup(user, enc.codeHash)
    expect(res.ok).toBe(true)
    expect(Object.keys(res).sort()).toEqual(['encounterId', 'name', 'ok', 'seats', 'status'])
    expect(res.seats).toHaveLength(enc.state.participants.length)
    for (const s of res.seats)
      expect(Object.keys(s).sort()).toEqual(['claimed', 'displayName', 'participantId'])
    const text = JSON.stringify(res)
    for (const c of enc.state.creatures) {
      expect(text.includes(c.id) || text.includes(c.dmLabel) || text.includes(c.publicId)).toBe(
        false,
      )
    }
  })

  it('wrong, malformed, and expired codes all return the same generic failure', async () => {
    const enc = await seedLobby(db, ownerId)
    const user = await db.newUser({ anonymous: true })
    const wrong = await lookup(user, sha256('not-the-code'))
    const malformed = await lookup(user, 'nope')
    await db.admin.query(
      `update public.encounters set invite_expires_at = now() - interval '1 minute' where id = $1`,
      [enc.encounterId],
    )
    const expired = await lookup(user, enc.codeHash)
    expect(wrong).toEqual({ ok: false, code: 'invite_invalid' })
    expect(malformed).toEqual(wrong)
    expect(expired).toEqual(wrong)
  })

  it('stores only a hash of the code, never the plaintext', async () => {
    const enc = await seedLobby(db, ownerId)
    const r = await db.admin.query('select invite_code_hash from public.encounters where id = $1', [
      enc.encounterId,
    ])
    expect(r.rows[0].invite_code_hash).toBe(enc.codeHash)
    expect(r.rows[0].invite_code_hash).not.toContain(enc.code)
    const dump = await db.admin.query(
      `select count(*)::int as n from public.encounters e where e.state::text like '%' || $1 || '%'`,
      [enc.code],
    )
    expect(dump.rows[0].n).toBe(0)
  })

  it('rate limits repeated failures per user, then stays limited even for the right code', async () => {
    const enc = await seedLobby(db, ownerId)
    const guesser = await db.newUser({ anonymous: true })
    for (let i = 0; i < 10; i++)
      expect((await lookup(guesser, sha256(`guess-${i}`))).code).toBe('invite_invalid')
    expect(await lookup(guesser, sha256('guess-11'))).toMatchObject({
      ok: false,
      code: 'rate_limited',
    })
    expect(await lookup(guesser, enc.codeHash)).toMatchObject({ ok: false, code: 'rate_limited' })
    expect(await claim(guesser, enc, enc.state.participants[0]!.id)).toMatchObject({
      ok: false,
      code: 'rate_limited',
    })
    // another user is unaffected
    const other = await db.newUser({ anonymous: true })
    expect((await lookup(other, enc.codeHash)).ok).toBe(true)
  })
})

describe('seat claims', () => {
  it('claims a seat once and reflects it in the lobby; rejoin by the same user is idempotent', async () => {
    const enc = await seedLobby(db, ownerId)
    const pid = enc.state.participants[0]!.id
    const user = await db.newUser({ anonymous: true })
    expect(await claim(user, enc, pid)).toMatchObject({ ok: true, participantId: pid })
    expect(await claim(user, enc, pid)).toMatchObject({ ok: true, participantId: pid })
    const view = await lookup(await db.newUser({ anonymous: true }), enc.codeHash)
    expect(
      view.seats.find((s: { participantId: string; claimed: boolean }) => s.participantId === pid)
        .claimed,
    ).toBe(true)
  })

  it('a taken seat cannot be stolen, and one user cannot hold two seats', async () => {
    const enc = await seedLobby(db, ownerId)
    const [p1, p2] = enc.state.participants
    const first = await db.newUser({ anonymous: true })
    const second = await db.newUser({ anonymous: true })
    await claim(first, enc, p1!.id)
    expect(await claim(second, enc, p1!.id)).toMatchObject({ ok: false, code: 'seat_taken' })
    expect(await claim(first, enc, p2!.id)).toMatchObject({ ok: false, code: 'seat_taken' })
  })

  it('concurrent claims of the same seat produce exactly one winner', async () => {
    const enc = await seedLobby(db, ownerId)
    const pid = enc.state.participants[0]!.id
    const users = await Promise.all(
      Array.from({ length: 6 }, () => db.newUser({ anonymous: true })),
    )
    const results = await Promise.all(users.map((u) => claim(u, enc, pid)))
    expect(results.filter((r) => r.ok)).toHaveLength(1)
    expect(results.filter((r) => !r.ok).every((r) => r.code === 'seat_taken')).toBe(true)
    const holders = await db.admin.query(
      'select count(*)::int as n from public.encounter_participants where id = $1 and user_id is not null',
      [pid],
    )
    expect(holders.rows[0].n).toBe(1)
  })

  it('a wrong code or a participant from another encounter cannot claim', async () => {
    const a = await seedLobby(db, ownerId)
    const b = await seedLobby(db, ownerId)
    const user = await db.newUser({ anonymous: true })
    expect(await claim(user, a, a.state.participants[0]!.id, sha256('wrong'))).toMatchObject({
      ok: false,
      code: 'invite_invalid',
    })
    expect(await claim(user, a, b.state.participants[0]!.id)).toMatchObject({
      ok: false,
      code: 'invite_invalid',
    })
    expect(await claim(user, a, randomUUID())).toMatchObject({ ok: false, code: 'invite_invalid' })
  })

  it('claims are refused once the encounter is over', async () => {
    const enc = await seedLobby(db, ownerId)
    await db.admin.query(
      `update public.encounters set status = 'abandoned', state = jsonb_set(state, '{status}', '"abandoned"'), expires_at = now() + interval '7 days' where id = $1`,
      [enc.encounterId],
    )
    const user = await db.newUser({ anonymous: true })
    expect(await claim(user, enc, enc.state.participants[0]!.id)).toMatchObject({
      ok: false,
      code: 'invite_invalid',
    })
  })

  it('only the owner can release a seat; the seat can then be reclaimed by someone else', async () => {
    const enc = await seedLobby(db, ownerId)
    const pid = enc.state.participants[0]!.id
    const first = await db.newUser({ anonymous: true })
    await claim(first, enc, pid)
    const intruder = await db.newUser()
    expect(await db.rpc('release_seat', [intruder, enc.encounterId, pid])).toMatchObject({
      ok: false,
      code: 'forbidden',
    })
    expect(await db.rpc('release_seat', [first, enc.encounterId, pid])).toMatchObject({
      ok: false,
      code: 'forbidden',
    })
    expect(await db.rpc('release_seat', [ownerId, enc.encounterId, pid])).toMatchObject({
      ok: true,
    })
    const second = await db.newUser({ anonymous: true })
    expect(await claim(second, enc, pid)).toMatchObject({ ok: true })
  })
})
