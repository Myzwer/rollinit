import { randomUUID } from 'node:crypto'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { buildProjections } from '../../src/domain/projection'
import { skirmishRound1, skirmishRound2 } from '../../src/fixtures/states'
import {
  claimAs,
  makeOwner,
  seedState,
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

const hash = () => sha256(randomUUID())
const rpc = (name: string, args: unknown[]) => db.rpc(name, args)

async function seated(template = skirmishRound2) {
  const enc = await seedState(db, ownerId, template)
  const [p1, p2, p3] = enc.state.participants
  const u1 = await claimAs(db, enc, p1!.id)
  const u2 = await claimAs(db, enc, p2!.id)
  const u3 = await claimAs(db, enc, p3!.id)
  const visible = enc.state.creatures.find((c) => c.visibility === 'visible')!
  const hidden = enc.state.creatures.find((c) => c.visibility === 'hidden')!
  return {
    enc,
    u1,
    u2,
    u3,
    p1: p1!.id,
    p2: p2!.id,
    p3: p3!.id,
    visible: visible.publicId,
    hidden: hidden.publicId,
  }
}

describe('collaboration gating', () => {
  it('is locked in round 1 for nickname, intel and journal, but private notes still work', async () => {
    const { enc, u1, visible } = await seated(skirmishRound1)
    expect(
      await rpc('collab_set_nickname', [
        u1,
        enc.encounterId,
        randomUUID(),
        hash(),
        visible,
        'Lorem',
      ]),
    ).toMatchObject({ ok: false, code: 'collaboration_locked' })
    expect(
      await rpc('collab_update_intel', [
        u1,
        enc.encounterId,
        randomUUID(),
        hash(),
        visible,
        0,
        { note: 'x' },
      ]),
    ).toMatchObject({ ok: false, code: 'collaboration_locked' })
    expect(
      await rpc('collab_add_journal', [
        u1,
        enc.encounterId,
        randomUUID(),
        hash(),
        visible,
        'Lorem ipsum',
      ]),
    ).toMatchObject({ ok: false, code: 'collaboration_locked' })
    expect(
      await rpc('collab_save_note', [u1, enc.encounterId, randomUUID(), hash(), 'Lorem']),
    ).toMatchObject({ ok: true })
  })

  it('opens in round 2; hidden and nonexistent targets are indistinguishable', async () => {
    const { enc, u1, visible, hidden } = await seated()
    expect(
      await rpc('collab_add_journal', [
        u1,
        enc.encounterId,
        randomUUID(),
        hash(),
        visible,
        'Lorem ipsum',
      ]),
    ).toMatchObject({ ok: true })
    const hiddenRes = await rpc('collab_add_journal', [
      u1,
      enc.encounterId,
      randomUUID(),
      hash(),
      hidden,
      'Lorem ipsum',
    ])
    const missingRes = await rpc('collab_add_journal', [
      u1,
      enc.encounterId,
      randomUUID(),
      hash(),
      'zzzzzzzzzzzzzzzz',
      'Lorem ipsum',
    ])
    expect(hiddenRes).toEqual({ ok: false, code: 'target_not_found' })
    expect(missingRes).toEqual(hiddenRes)
  })

  it('stays unlocked after the DM rewinds to round 1; hidden targets stay protected', async () => {
    const rewound = structuredClone(skirmishRound2)
    rewound.round = 1
    rewound.turn = { ...rewound.turn!, round: 1 }
    const { enc, u1, visible, hidden } = await seated(rewound)
    expect(
      await rpc('collab_add_journal', [
        u1,
        enc.encounterId,
        randomUUID(),
        hash(),
        visible,
        'Lorem ipsum',
      ]),
    ).toMatchObject({ ok: true })
    expect(
      await rpc('collab_add_journal', [
        u1,
        enc.encounterId,
        randomUUID(),
        hash(),
        hidden,
        'Lorem ipsum',
      ]),
    ).toEqual({ ok: false, code: 'target_not_found' })
  })

  it('non-members and released seats cannot write', async () => {
    const { enc, visible, p1, u1 } = await seated()
    const stranger = await db.newUser({ anonymous: true })
    expect(
      await rpc('collab_add_journal', [
        stranger,
        enc.encounterId,
        randomUUID(),
        hash(),
        visible,
        'Lorem',
      ]),
    ).toMatchObject({ ok: false, code: 'not_a_member' })
    await rpc('release_seat', [ownerId, enc.encounterId, p1])
    expect(
      await rpc('collab_add_journal', [
        u1,
        enc.encounterId,
        randomUUID(),
        hash(),
        visible,
        'Lorem',
      ]),
    ).toMatchObject({ ok: false, code: 'not_a_member' })
  })

  it('attributes writes to the verified seat, never to a supplied participant', async () => {
    const { enc, u2, p2, visible } = await seated()
    const res = await rpc('collab_add_journal', [
      u2,
      enc.encounterId,
      randomUUID(),
      hash(),
      visible,
      'Lorem ipsum',
    ])
    expect(res.ok).toBe(true)
    const row = await db.admin.query(
      'select participant_id from public.creature_journal_entries where encounter_id = $1',
      [enc.encounterId],
    )
    expect(row.rows.map((r) => r.participant_id)).toEqual([p2])
  })

  it('is idempotent per command id and rejects reuse with another payload', async () => {
    const { enc, u1, visible } = await seated()
    const id = randomUUID()
    const h = hash()
    const first = await rpc('collab_add_journal', [
      u1,
      enc.encounterId,
      id,
      h,
      visible,
      'Lorem ipsum',
    ])
    const again = await rpc('collab_add_journal', [
      u1,
      enc.encounterId,
      id,
      h,
      visible,
      'Lorem ipsum',
    ])
    expect(first.status).toBe('applied')
    expect(again.status).toBe('duplicate')
    const n = await db.admin.query(
      'select count(*)::int as n from public.creature_journal_entries where encounter_id = $1',
      [enc.encounterId],
    )
    expect(n.rows[0].n).toBe(1)
    expect(
      await rpc('collab_add_journal', [u1, enc.encounterId, id, hash(), visible, 'Different']),
    ).toMatchObject({ ok: false, code: 'command_id_reused' })
  })

  it('intel uses optimistic revisions so concurrent edits are not silently overwritten', async () => {
    const { enc, u1, u2, visible } = await seated()
    const first = await rpc('collab_update_intel', [
      u1,
      enc.encounterId,
      randomUUID(),
      hash(),
      visible,
      0,
      { note: 'Lorem' },
    ])
    expect(first).toMatchObject({ ok: true, result: { rev: 1 } })
    const stale = await rpc('collab_update_intel', [
      u2,
      enc.encounterId,
      randomUUID(),
      hash(),
      visible,
      0,
      { note: 'Ipsum' },
    ])
    expect(stale).toMatchObject({ ok: false, code: 'stale_revision', rev: 1 })
    expect(
      await rpc('collab_update_intel', [
        u2,
        enc.encounterId,
        randomUUID(),
        hash(),
        visible,
        1,
        { note: 'Ipsum' },
      ]),
    ).toMatchObject({ ok: true, result: { rev: 2 } })
  })

  it('refuses collaboration writes after the encounter completes', async () => {
    const { enc, u1, visible } = await seated()
    await db.admin.query(
      `update public.encounters set status = 'completed', state = jsonb_set(state, '{status}', '"completed"'), completed_at = now(), expires_at = now() + interval '7 days' where id = $1`,
      [enc.encounterId],
    )
    expect(
      await rpc('collab_add_journal', [
        u1,
        enc.encounterId,
        randomUUID(),
        hash(),
        visible,
        'Lorem',
      ]),
    ).toMatchObject({ ok: false, code: 'invalid_lifecycle' })
    expect(
      await rpc('collab_save_note', [u1, enc.encounterId, randomUUID(), hash(), 'Lorem']),
    ).toMatchObject({ ok: true })
  })
})

describe('suggestions', () => {
  it('deliver only to sender and recipient; self, unknown and opted-out recipients look identical', async () => {
    const { enc, u1, u2, u3, p1, p2, p3 } = await seated()
    const up = (user: string, to: string, round = 3) =>
      rpc('collab_upsert_suggestion', [
        user,
        enc.encounterId,
        randomUUID(),
        hash(),
        to,
        round,
        'Lorem ipsum',
      ])
    expect(await up(u1, p2)).toMatchObject({ ok: true })
    await rpc('collab_set_suggestions_opt_out', [u3, enc.encounterId, randomUUID(), hash(), true])
    const optedOut = await up(u1, p3)
    const self = await up(u1, p1)
    const unknown = await up(u1, randomUUID())
    expect(optedOut).toEqual({ ok: false, code: 'target_not_found' })
    expect(self).toEqual(optedOut)
    expect(unknown).toEqual(optedOut)
    const readAs = (uid: string) =>
      db.as(
        'authenticated',
        uid,
        async (c) =>
          (await c.query('select recipient_participant_id from public.encounter_turn_suggestions'))
            .rows,
      )
    expect(await readAs(u1)).toHaveLength(1)
    expect(await readAs(u2)).toHaveLength(1)
    expect(await readAs(u3)).toEqual([])
  })

  it('stops after the feature is disabled', async () => {
    const { enc, u1, p2 } = await seated()
    const proj = await db.admin.query(
      `select projection from public.encounter_projections where encounter_id = $1 and audience = 'public'`,
      [enc.encounterId],
    )
    const doc = proj.rows[0].projection
    doc.features.suggestionsEnabled = false
    await db.admin.query(
      `update public.encounter_projections set projection = $2 where encounter_id = $1 and audience = 'public'`,
      [enc.encounterId, JSON.stringify(doc)],
    )
    expect(
      await rpc('collab_upsert_suggestion', [
        u1,
        enc.encounterId,
        randomUUID(),
        hash(),
        p2,
        3,
        'Lorem',
      ]),
    ).toMatchObject({ ok: false, code: 'feature_disabled' })
  })
})

// ---- Retention -------------------------------------------------------------------------------------

async function lobbyFrom(template = skirmishRound1): Promise<SeededEncounter> {
  return seedState(db, ownerId, template)
}
const complete = (id: string, expiresSql: string, keep = false) =>
  db.admin.query(
    `update public.encounters set status = 'completed', state = jsonb_set(state, '{status}', '"completed"'),
            completed_at = now() - interval '10 days', expires_at = ${expiresSql}, keep = $2 where id = $1`,
    [id, keep],
  )
const exists = async (id: string) =>
  (await db.admin.query('select 1 from public.encounters where id = $1', [id])).rowCount === 1

describe('retention', () => {
  it('completing an encounter schedules deletion 7 days out unless kept', async () => {
    const enc = await lobbyFrom()
    const done = { ...structuredClone(enc.state), status: 'completed' as const }
    const p = buildProjections(done, 3)
    const res = await rpc('commit_encounter_command', [
      enc.encounterId,
      randomUUID(),
      ownerId,
      'dm',
      'encounter.end',
      'c'.repeat(64),
      2,
      enc.state.turn!.occurrenceId,
      'applied',
      done,
      'completed',
      [
        { audience: 'public', projection: p.public },
        ...p.seats.map((s) => ({ audience: s.participantId, projection: s })),
      ],
      null,
    ])
    expect(res).toMatchObject({ ok: true, status: 'applied', version: 3 })
    const r = await db.admin.query(
      `select expires_at - completed_at as span, completed_at is not null as has_completed from public.encounters where id = $1`,
      [enc.encounterId],
    )
    expect(r.rows[0].has_completed).toBe(true)
    expect(r.rows[0].span.days).toBe(7)
  })

  it('sweep removes only expired, un-kept completed runs and never touches live runs or the library', async () => {
    const expired = await lobbyFrom()
    const notYet = await lobbyFrom()
    const kept = await lobbyFrom()
    const active = await lobbyFrom()
    const lobby = await seedState(db, ownerId, {
      ...structuredClone(skirmishRound1),
      status: 'lobby',
      round: 0,
      turn: null,
    })
    await db.admin.query(
      `insert into public.creatures (id, owner_id, name, schema_version, definition) values ($1, $2, 'Lorem Creature', 1, '{}'::jsonb)`,
      [randomUUID(), ownerId],
    )
    await db.admin.query(
      `insert into public.party_characters (owner_id, character_name) values ($1, 'John LastName')`,
      [ownerId],
    )

    await complete(expired.encounterId, `now() - interval '1 day'`)
    await complete(notYet.encounterId, `now() + interval '3 days'`)
    await complete(kept.encounterId, `now() - interval '1 day'`, true)

    const removed = await rpc('sweep_expired_encounters', [new Date().toISOString()])
    expect(removed).toBe(1)
    expect(await exists(expired.encounterId)).toBe(false)
    expect(await exists(notYet.encounterId)).toBe(true)
    expect(await exists(kept.encounterId)).toBe(true)
    expect(await exists(active.encounterId)).toBe(true)
    expect(await exists(lobby.encounterId)).toBe(true)
    // cascade removed only the temporary data of the swept encounter
    for (const t of [
      'encounter_participants',
      'encounter_projections',
      'encounter_command_receipts',
    ]) {
      const n = await db.admin.query(
        `select count(*)::int as n from public.${t} where encounter_id = $1`,
        [expired.encounterId],
      )
      expect(n.rows[0].n, t).toBe(0)
    }
    expect(
      (await db.admin.query('select count(*)::int as n from public.creatures')).rows[0].n,
    ).toBeGreaterThan(0)
    expect(
      (await db.admin.query('select count(*)::int as n from public.party_characters')).rows[0].n,
    ).toBeGreaterThan(0)
  })

  it('keep/un-keep only applies to completed runs; un-keeping grants a grace period', async () => {
    const live = await lobbyFrom()
    expect(await rpc('set_encounter_keep', [ownerId, live.encounterId, true])).toMatchObject({
      ok: false,
      code: 'invalid_lifecycle',
    })
    const done = await lobbyFrom()
    await complete(done.encounterId, `now() - interval '1 day'`, true)
    expect(await rpc('set_encounter_keep', [ownerId, done.encounterId, false])).toMatchObject({
      ok: true,
    })
    const r = await db.admin.query(
      `select keep, expires_at > now() as in_future from public.encounters where id = $1`,
      [done.encounterId],
    )
    expect(r.rows[0]).toEqual({ keep: false, in_future: true })
    expect(await rpc('sweep_expired_encounters', [new Date().toISOString()])).toBe(0)
    const stranger = await db.newUser()
    expect(await rpc('set_encounter_keep', [stranger, done.encounterId, true])).toMatchObject({
      ok: false,
      code: 'target_not_found',
    })
  })

  it('delete is owner-only and refuses active or paused runs', async () => {
    const live = await lobbyFrom()
    expect(await rpc('delete_encounter', [ownerId, live.encounterId])).toMatchObject({
      ok: false,
      code: 'invalid_lifecycle',
    })
    const done = await lobbyFrom()
    await complete(done.encounterId, `now() + interval '2 days'`)
    const stranger = await db.newUser()
    expect(await rpc('delete_encounter', [stranger, done.encounterId])).toMatchObject({
      ok: false,
      code: 'target_not_found',
    })
    expect(await rpc('delete_encounter', [ownerId, done.encounterId])).toMatchObject({ ok: true })
    expect(await exists(done.encounterId)).toBe(false)
  })

  it('only the registered owner can create an encounter', async () => {
    const notOwner = await db.newUser()
    const lobby = structuredClone({
      ...skirmishRound1,
      status: 'lobby' as const,
      round: 0,
      turn: null,
    })
    expect(
      await rpc('create_encounter', [notOwner, null, lobby, lobby.participants, hash(), null, []]),
    ).toMatchObject({ ok: false, code: 'forbidden' })
  })
})
