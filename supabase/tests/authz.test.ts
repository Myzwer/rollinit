import { randomUUID } from 'node:crypto'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { skirmishRound1 } from '../../src/fixtures/states'
import {
  claimAs,
  makeOwner,
  seedState,
  sha256,
  startTestDb,
  type Role,
  type SeededEncounter,
  type TestDb,
} from './support/harness'

let db: TestDb
let ownerId: string
let enc: SeededEncounter
let playerA: string
let playerB: string
let stranger: string
let pidA: string
let pidB: string

const q = (role: Role, uid: string | null, sql: string, params: unknown[] = []) =>
  db.as(role, uid, async (c) => (await c.query(sql, params)).rows)

beforeAll(async () => {
  db = await startTestDb()
  ownerId = await makeOwner(db)
  enc = await seedState(db, ownerId, skirmishRound1)
  const seats = enc.state.participants
  pidA = seats[0]!.id
  pidB = seats[1]!.id
  playerA = await claimAs(db, enc, pidA)
  playerB = await claimAs(db, enc, pidB)
  stranger = await db.newUser({ anonymous: true })
})
afterAll(async () => {
  await db?.stop()
})

describe('grants: nothing is public, players cannot write or call privileged functions', () => {
  it('anon and PUBLIC have no privileges on any public table', async () => {
    const r = await db.admin.query(
      `select c.relname,
              has_table_privilege('anon', c.oid, 'select,insert,update,delete,truncate,references,trigger') as anon_any
         from pg_class c join pg_namespace n on n.oid = c.relnamespace
        where n.nspname = 'public' and c.relkind in ('r','p','v','m')`,
    )
    expect(r.rows.length).toBeGreaterThan(10)
    for (const row of r.rows) expect(row.anon_any, `anon on ${row.relname}`).toBe(false)
  })

  it('authenticated has SELECT only: no insert/update/delete/truncate on any public table', async () => {
    const r = await db.admin.query(
      `select c.relname,
              has_table_privilege('authenticated', c.oid, 'insert') as i,
              has_table_privilege('authenticated', c.oid, 'update') as u,
              has_table_privilege('authenticated', c.oid, 'delete') as d,
              has_table_privilege('authenticated', c.oid, 'truncate') as t
         from pg_class c join pg_namespace n on n.oid = c.relnamespace
        where n.nspname = 'public' and c.relkind in ('r','p')`,
    )
    for (const row of r.rows) {
      expect([row.i, row.u, row.d, row.t], `authenticated writes on ${row.relname}`).toEqual([
        false,
        false,
        false,
        false,
      ])
    }
    // column-level write grants would also be a hole
    const cols = await db.admin.query(
      `select table_name, column_name from information_schema.column_privileges
        where table_schema = 'public' and grantee in ('authenticated', 'anon', 'PUBLIC')
          and privilege_type in ('INSERT', 'UPDATE')`,
    )
    expect(cols.rows).toEqual([])
  })

  it('no public/app_private function is executable by anon, and none of the privileged RPCs by authenticated', async () => {
    const r = await db.admin.query(
      `select n.nspname, p.proname, pg_get_function_identity_arguments(p.oid) as args,
              has_function_privilege('anon', p.oid, 'execute') as anon_exec,
              has_function_privilege('authenticated', p.oid, 'execute') as auth_exec
         from pg_proc p join pg_namespace n on n.oid = p.pronamespace
        where n.nspname in ('public', 'app_private')`,
    )
    expect(r.rows.length).toBeGreaterThan(20)
    const readOnlyHelpers = new Set([
      'is_owner',
      'encounter_readable',
      'owns_encounter',
      'my_participant',
    ])
    for (const f of r.rows) {
      expect(f.anon_exec, `anon can execute ${f.nspname}.${f.proname}`).toBe(false)
      if (f.nspname === 'public' || !readOnlyHelpers.has(f.proname)) {
        expect(f.auth_exec, `authenticated can execute ${f.nspname}.${f.proname}(${f.args})`).toBe(
          false,
        )
      }
    }
  })

  it('a signed-in player cannot call the commit or join RPCs directly', async () => {
    await expect(
      q(
        'authenticated',
        playerA,
        `select public.commit_encounter_command($1, $2, $3, 'dm', 'turn.advance', $4, 2, null, 'applied', '{}'::jsonb, 'active', '[]'::jsonb, null)`,
        [enc.encounterId, randomUUID(), playerA, sha256('x')],
      ),
    ).rejects.toThrow(/permission denied/)
    await expect(
      q('authenticated', playerA, 'select public.claim_seat($1, $2, $3, $4)', [
        playerA,
        enc.encounterId,
        enc.codeHash,
        pidA,
      ]),
    ).rejects.toThrow(/permission denied/)
    await expect(
      q('anon', null, 'select public.lookup_lobby($1, $2)', [playerA, enc.codeHash]),
    ).rejects.toThrow(/permission denied/)
  })

  it('a signed-in player cannot write any table directly', async () => {
    await expect(
      q(
        'authenticated',
        playerA,
        `update public.encounters set state = '{}'::jsonb where id = $1`,
        [enc.encounterId],
      ),
    ).rejects.toThrow(/permission denied/)
    await expect(
      q(
        'authenticated',
        playerA,
        `update public.encounter_projections set projection = '{}'::jsonb`,
      ),
    ).rejects.toThrow(/permission denied/)
    await expect(
      q(
        'authenticated',
        playerA,
        `insert into public.encounter_command_receipts (encounter_id) values ($1)`,
        [enc.encounterId],
      ),
    ).rejects.toThrow(/permission denied/)
    await expect(
      q('authenticated', playerA, `update public.encounter_participants set user_id = $1`, [
        playerA,
      ]),
    ).rejects.toThrow(/permission denied/)
    await expect(q('authenticated', playerA, `delete from public.encounters`)).rejects.toThrow(
      /permission denied/,
    )
    await expect(
      q('authenticated', ownerId, `update public.encounters set version = 99`),
    ).rejects.toThrow(/permission denied/)
  })

  it('anon cannot read anything', async () => {
    for (const t of [
      'encounters',
      'encounter_projections',
      'creatures',
      'encounter_participants',
      'join_attempts',
    ]) {
      await expect(q('anon', null, `select * from public.${t}`), t).rejects.toThrow(
        /permission denied/,
      )
    }
  })
})

describe('reads: players only ever see their projections', () => {
  it('players cannot read authoritative state, creatures, receipts or seat ownership', async () => {
    expect(await q('authenticated', playerA, 'select id from public.encounters')).toEqual([])
    expect(await q('authenticated', playerA, 'select id from public.creatures')).toEqual([])
    expect(
      await q('authenticated', playerA, 'select * from public.encounter_command_receipts'),
    ).toEqual([])
    expect(
      await q('authenticated', playerA, 'select * from public.encounter_participants'),
    ).toEqual([])
    expect(await q('authenticated', playerA, 'select * from public.prepared_encounters')).toEqual(
      [],
    )
    expect(await q('authenticated', playerA, 'select * from public.app_settings')).toEqual([])
    await expect(q('authenticated', playerA, 'select * from public.join_attempts')).rejects.toThrow(
      /permission denied/,
    )
  })

  it('a player sees exactly the public projection and their own seat projection', async () => {
    const rows = await q(
      'authenticated',
      playerA,
      'select audience, version, projection from public.encounter_projections order by audience',
    )
    expect(rows.map((r) => r.audience).sort()).toEqual(['public', pidA].sort())
    for (const r of rows) expect(Number(r.version)).toBe(2)
    // other seat is invisible, even by explicit filter
    expect(
      await q(
        'authenticated',
        playerA,
        'select 1 from public.encounter_projections where audience = $1',
        [pidB],
      ),
    ).toEqual([])
  })

  it('no hidden combatant or private field appears in what a player can read', async () => {
    const hidden = enc.state.creatures.filter((c) => c.visibility === 'hidden')
    expect(hidden.length).toBeGreaterThan(0)
    const rows = await q(
      'authenticated',
      playerA,
      'select projection from public.encounter_projections',
    )
    const blob = JSON.stringify(rows)
    for (const h of hidden) {
      for (const secret of [h.id, h.publicId, h.dmLabel, h.publicLabel, h.definitionKey]) {
        expect(blob.includes(secret), `leaked ${secret}`).toBe(false)
      }
    }
    expect(blob).not.toMatch(
      /"(dmLabel|hp|maxHp|definitions|ledger|prompts|abilityUses|userId)"\s*:/,
    )
  })

  it('a non-member, signed-in user sees nothing', async () => {
    expect(
      await q('authenticated', stranger, 'select * from public.encounter_projections'),
    ).toEqual([])
    expect(await q('authenticated', stranger, 'select id from public.encounters')).toEqual([])
  })

  it('the owner can read state and receipts but never the invite code hash column', async () => {
    const rows = await q(
      'authenticated',
      ownerId,
      'select id, version, state from public.encounters',
    )
    expect(rows).toHaveLength(1)
    expect(Number(rows[0]!.version)).toBe(2)
    await expect(
      q('authenticated', ownerId, 'select invite_code_hash from public.encounters'),
    ).rejects.toThrow(/permission denied/)
    await expect(
      q('authenticated', playerA, 'select invite_code_hash from public.encounters'),
    ).rejects.toThrow(/permission denied/)
  })

  it('private notes are readable only by the owning seat (not other players, not the DM)', async () => {
    const note = await db.rpc('collab_save_note', [
      playerA,
      enc.encounterId,
      randomUUID(),
      sha256('note'),
      'Lorem ipsum note.',
    ])
    expect(note.ok).toBe(true)
    expect(
      await q('authenticated', playerA, 'select note from public.encounter_private_notes'),
    ).toHaveLength(1)
    expect(
      await q('authenticated', playerB, 'select note from public.encounter_private_notes'),
    ).toEqual([])
    expect(
      await q('authenticated', ownerId, 'select note from public.encounter_private_notes'),
    ).toEqual([])
    expect(
      await q('authenticated', stranger, 'select note from public.encounter_private_notes'),
    ).toEqual([])
  })

  it('releasing a seat removes that user’s access immediately', async () => {
    const extra = await claimAs(db, enc, enc.state.participants[2]!.id)
    expect(
      (await q('authenticated', extra, 'select 1 from public.encounter_projections')).length,
    ).toBe(2)
    const released = await db.rpc('release_seat', [
      ownerId,
      enc.encounterId,
      enc.state.participants[2]!.id,
    ])
    expect(released.ok).toBe(true)
    expect(await q('authenticated', extra, 'select 1 from public.encounter_projections')).toEqual(
      [],
    )
  })

  it('expired completed encounters are unreadable by everyone even before the sweep runs', async () => {
    const other = await seedState(db, ownerId, skirmishRound1)
    const p = await claimAs(db, other, other.state.participants[0]!.id)
    expect((await q('authenticated', p, 'select 1 from public.encounter_projections')).length).toBe(
      2,
    )
    await db.admin.query(
      `update public.encounters set status = 'completed', state = jsonb_set(state, '{status}', '"completed"'), completed_at = now() - interval '9 days', expires_at = now() - interval '2 days' where id = $1`,
      [other.encounterId],
    )
    expect(await q('authenticated', p, 'select 1 from public.encounter_projections')).toEqual([])
    const ownerRows = await q(
      'authenticated',
      ownerId,
      'select id from public.encounters where id = $1',
      [other.encounterId],
    )
    expect(ownerRows).toEqual([])
  })
})
