import { randomUUID } from 'node:crypto'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { processCommand } from '../../api/_lib/pipeline'
import type { PipelineDeps } from '../../api/_lib/ports'
import { ServiceEncounterStore } from '../../api/_server/encounter-store'
import { skirmishRound1 } from '../../src/fixtures/states'
import type { Reducer } from '../../src/domain/contract'
import type { LiveStateV1 } from '../../src/schemas/live-state'
import { leakyReducer, toyReducer } from '../../tests/support/toy-reducer'
import {
  claimAs,
  makeOwner,
  seedState,
  startTestDb,
  type SeededEncounter,
  type TestDb,
} from './support/harness'
import { PgServiceDb } from './support/pg-service-db'

let db: TestDb
let ownerId: string

const store = () => new ServiceEncounterStore(new PgServiceDb(db))

/** Wraps the store so a test can assert WHY the database rejected a commit (not just that it failed). */
function recordingStore() {
  const inner = store()
  const seen: string[] = []
  return {
    seen,
    store: {
      load: inner.load.bind(inner),
      findReceipt: inner.findReceipt.bind(inner),
      resolveActor: inner.resolveActor.bind(inner),
      commit: async (input: Parameters<typeof inner.commit>[0]) => {
        try {
          return await inner.commit(input)
        } catch (e) {
          seen.push((e as Error).message)
          throw e
        }
      },
    },
  }
}

const deps = (over: Partial<PipelineDeps> = {}): PipelineDeps => ({
  store: store(),
  reducer: toyReducer,
  now: () => new Date().toISOString(),
  newId: () => randomUUID(),
  newPublicId: () => randomUUID().replace(/-/g, '').slice(0, 16),
  ...over,
})

/** Active encounter where it is the first PC's turn; three claimed seats. */
async function setup(): Promise<{
  enc: SeededEncounter
  dm: string
  a: string
  b: string
  pidA: string
  pidB: string
}> {
  const template = structuredClone(skirmishRound1)
  const [pa] = template.participants
  const slot = template.slots.find((s) => s.kind === 'participant' && s.participantId === pa!.id)!
  template.turn = { ...template.turn!, slotId: slot.id, endedAt: null }
  const enc = await seedState(db, ownerId, template)
  const [p1, p2] = enc.state.participants
  const a = await claimAs(db, enc, p1!.id)
  const b = await claimAs(db, enc, p2!.id)
  return { enc, dm: ownerId, a, b, pidA: p1!.id, pidB: p2!.id }
}

const occ = (s: LiveStateV1) => s.turn!.occurrenceId
const row = async (id: string) =>
  (await db.admin.query('select version, status, state from public.encounters where id = $1', [id]))
    .rows[0]
const receipts = async (id: string) =>
  Number(
    (
      await db.admin.query(
        'select count(*)::int as n from public.encounter_command_receipts where encounter_id = $1',
        [id],
      )
    ).rows[0].n,
  )
const env = (encounterId: string, command: unknown, commandId = randomUUID()) => ({
  commandId,
  encounterId,
  command,
})

beforeAll(async () => {
  db = await startTestDb()
  ownerId = await makeOwner(db)
})
afterAll(async () => {
  await db?.stop()
})

describe('identity, role and envelope', () => {
  it('rejects unauthenticated callers and unknown encounters / non-members identically', async () => {
    const { enc } = await setup()
    const body = env(enc.encounterId, { kind: 'encounter.pause' })
    const unauth = await processCommand(deps(), null, body)
    expect(unauth).toMatchObject({ ok: false, error: { code: 'unauthenticated' } })
    const stranger = await db.newUser({ anonymous: true })
    const nonMember = await processCommand(deps(), stranger, body)
    const missing = await processCommand(
      deps(),
      ownerId,
      env(randomUUID(), { kind: 'encounter.pause' }),
    )
    expect(nonMember).toMatchObject({ ok: false, error: { code: 'not_a_member' } })
    expect(missing).toEqual(nonMember) // existence cannot be probed
    expect((await row(enc.encounterId)).version).toBe('2')
  })

  it('players cannot issue DM commands; DM cannot issue player-only commands', async () => {
    const { enc, a, dm } = await setup()
    const cur = occ(enc.state)
    for (const command of [
      { kind: 'turn.advance', expectedTurnOccurrenceId: cur },
      { kind: 'encounter.pause' },
      { kind: 'encounter.end', confirm: true },
    ]) {
      expect(await processCommand(deps(), a, env(enc.encounterId, command))).toMatchObject({
        ok: false,
        error: { code: 'forbidden' },
      })
    }
    expect(
      await processCommand(
        deps(),
        dm,
        env(enc.encounterId, { kind: 'turn.end_mine', expectedTurnOccurrenceId: cur }),
      ),
    ).toMatchObject({
      ok: false,
      error: { code: 'forbidden' },
    })
    expect((await row(enc.encounterId)).version).toBe('2')
    expect(await receipts(enc.encounterId)).toBe(0) // failed commands leave no receipt
  })

  it('a client cannot supply actor, role, state or version (strict envelope)', async () => {
    const { enc, a } = await setup()
    for (const extra of [
      { actor: 'dm' },
      { role: 'dm' },
      { state: {} },
      { expectedVersion: 2 },
      { userId: ownerId },
    ]) {
      const res = await processCommand(deps(), a, {
        ...env(enc.encounterId, { kind: 'encounter.pause' }),
        ...extra,
      })
      expect(res).toMatchObject({ ok: false, error: { code: 'invalid_command' } })
    }
    const sneaky = await processCommand(
      deps(),
      a,
      env(enc.encounterId, { kind: 'encounter.pause', asDm: true }),
    )
    expect(sneaky).toMatchObject({ ok: false, error: { code: 'invalid_command' } })
    expect(
      await processCommand(deps(), a, env(enc.encounterId, { kind: 'delete.everything' })),
    ).toMatchObject({
      ok: false,
      error: { code: 'unknown_command' },
    })
    expect((await row(enc.encounterId)).version).toBe('2')
  })

  it('error responses never contain stack traces or ids from private state', async () => {
    const { enc, a } = await setup()
    const res = await processCommand(deps(), a, env(enc.encounterId, { kind: 'encounter.pause' }))
    const text = JSON.stringify(res)
    expect(text).not.toMatch(/at .*\(.*:\d+:\d+\)/)
    expect(text).not.toContain(enc.state.creatures[0]!.id)
  })
})

describe('turn authority and stale occurrences', () => {
  it('only the active seat may end a turn; applying changes the occurrence and bumps the version', async () => {
    const { enc, a, b } = await setup()
    const guard = occ(enc.state)
    const notYours = await processCommand(
      deps(),
      b,
      env(enc.encounterId, { kind: 'turn.end_mine', expectedTurnOccurrenceId: guard }),
    )
    expect(notYours).toMatchObject({ ok: false, error: { code: 'not_active_turn' } })
    const mine = await processCommand(
      deps(),
      a,
      env(enc.encounterId, { kind: 'turn.end_mine', expectedTurnOccurrenceId: guard }),
    )
    expect(mine).toMatchObject({ ok: true, result: { status: 'applied', encounterVersion: 3 } })
    const after = await row(enc.encounterId)
    expect(after.version).toBe('3')
    expect(occ(after.state)).not.toBe(guard)
    // projections were swapped atomically with the state
    const versions = await db.admin.query(
      'select distinct version from public.encounter_projections where encounter_id = $1',
      [enc.encounterId],
    )
    expect(versions.rows.map((r) => Number(r.version))).toEqual([3])
  })

  it('a stale advance is a durable no-op, never a second advance', async () => {
    const { enc, dm, a } = await setup()
    const guard = occ(enc.state)
    const first = await processCommand(
      deps(),
      dm,
      env(enc.encounterId, { kind: 'turn.advance', expectedTurnOccurrenceId: guard }),
    )
    expect(first).toMatchObject({ ok: true, result: { status: 'applied' } })
    const afterFirst = await row(enc.encounterId)

    // another device / a double tap with the OLD occurrence and a fresh command id
    const staleId = randomUUID()
    const stale = await processCommand(
      deps(),
      dm,
      env(enc.encounterId, { kind: 'turn.advance', expectedTurnOccurrenceId: guard }, staleId),
    )
    expect(stale).toMatchObject({ ok: true, result: { status: 'stale_noop', encounterVersion: 3 } })
    expect((await row(enc.encounterId)).version).toBe('3')
    expect(occ((await row(enc.encounterId)).state)).toBe(occ(afterFirst.state))

    // replaying the stale command stays a stable outcome
    const replay = await processCommand(
      deps(),
      dm,
      env(enc.encounterId, { kind: 'turn.advance', expectedTurnOccurrenceId: guard }, staleId),
    )
    expect(replay).toMatchObject({ ok: true, result: { status: 'duplicate', encounterVersion: 3 } })

    // the player's double-tapped "end my turn" after the DM advanced is also harmless
    const late = await processCommand(
      deps(),
      a,
      env(enc.encounterId, { kind: 'turn.end_mine', expectedTurnOccurrenceId: guard }),
    )
    expect(late).toMatchObject({ ok: true, result: { status: 'stale_noop' } })
    expect((await row(enc.encounterId)).version).toBe('3')
  })

  it('a stale intent from a non-member or wrong role is still refused, not no-op’d', async () => {
    const { enc, a } = await setup()
    const guard = occ(enc.state)
    await processCommand(
      deps(),
      ownerId,
      env(enc.encounterId, { kind: 'turn.advance', expectedTurnOccurrenceId: guard }),
    )
    const res = await processCommand(
      deps(),
      a,
      env(enc.encounterId, { kind: 'turn.advance', expectedTurnOccurrenceId: guard }),
    )
    expect(res).toMatchObject({ ok: false, error: { code: 'forbidden' } })
  })
})

describe('idempotency and command id reuse', () => {
  it('an exact retry returns the stored outcome without re-applying', async () => {
    const { enc, dm } = await setup()
    const id = randomUUID()
    const body = env(
      enc.encounterId,
      { kind: 'turn.advance', expectedTurnOccurrenceId: occ(enc.state) },
      id,
    )
    const first = await processCommand(deps(), dm, body)
    const second = await processCommand(deps(), dm, body)
    expect(first).toMatchObject({ ok: true, result: { status: 'applied', encounterVersion: 3 } })
    expect(second).toMatchObject({ ok: true, result: { status: 'duplicate', encounterVersion: 3 } })
    expect(second.ok && second.result.data).toEqual(first.ok && first.result.data)
    expect((await row(enc.encounterId)).version).toBe('3')
    expect(await receipts(enc.encounterId)).toBe(1)
  })

  it('a retry after a lost response returns the stored outcome even though the state has moved on', async () => {
    const { enc, dm } = await setup()
    const id = randomUUID()
    const body = env(enc.encounterId, { kind: 'encounter.pause' }, id)
    expect(await processCommand(deps(), dm, body)).toMatchObject({
      ok: true,
      result: { status: 'applied', encounterVersion: 3 },
    })
    // pausing again would now fail the lifecycle check, but the same command id must just replay
    expect(await processCommand(deps(), dm, body)).toMatchObject({
      ok: true,
      result: { status: 'duplicate', encounterVersion: 3 },
    })
    expect((await row(enc.encounterId)).version).toBe('3')
  })

  it('reusing a command id with another payload or another actor is rejected', async () => {
    const { enc, dm, a } = await setup()
    const id = randomUUID()
    const guard = occ(enc.state)
    await processCommand(deps(), dm, env(enc.encounterId, { kind: 'encounter.pause' }, id))
    const otherPayload = await processCommand(
      deps(),
      dm,
      env(enc.encounterId, { kind: 'encounter.resume' }, id),
    )
    expect(otherPayload).toMatchObject({ ok: false, error: { code: 'command_id_reused' } })
    // a different actor reusing the same id with the same bytes is also rejected (here: player is forbidden first)
    const stolen = await processCommand(
      deps(),
      a,
      env(enc.encounterId, { kind: 'encounter.pause' }, id),
    )
    expect(stolen.ok).toBe(false)
    expect((await row(enc.encounterId)).status).toBe('paused')
    void guard
  })

  it('the same command id is independent across encounters', async () => {
    const one = await setup()
    const two = await setup()
    const id = randomUUID()
    const r1 = await processCommand(
      deps(),
      one.dm,
      env(one.enc.encounterId, { kind: 'encounter.pause' }, id),
    )
    const r2 = await processCommand(
      deps(),
      two.dm,
      env(two.enc.encounterId, { kind: 'encounter.pause' }, id),
    )
    expect(r1).toMatchObject({ ok: true, result: { status: 'applied' } })
    expect(r2).toMatchObject({ ok: true, result: { status: 'applied' } })
  })
})

describe('lifecycle', () => {
  it('enforces per-command lifecycle states', async () => {
    const { enc, dm } = await setup()
    expect(
      await processCommand(deps(), dm, env(enc.encounterId, { kind: 'encounter.resume' })),
    ).toMatchObject({ ok: false, error: { code: 'invalid_lifecycle' } })
    expect(
      await processCommand(deps(), dm, env(enc.encounterId, { kind: 'encounter.pause' })),
    ).toMatchObject({ ok: true })
    const paused = await row(enc.encounterId)
    expect(paused.status).toBe('paused')
    expect(
      await processCommand(
        deps(),
        dm,
        env(enc.encounterId, { kind: 'turn.advance', expectedTurnOccurrenceId: occ(paused.state) }),
      ),
    ).toMatchObject({
      ok: false,
      error: { code: 'invalid_lifecycle' },
    })
    expect(
      await processCommand(deps(), dm, env(enc.encounterId, { kind: 'encounter.resume' })),
    ).toMatchObject({ ok: true })
  })

  it('the database itself refuses an illegal transition even if a server bug proposed it', async () => {
    const { enc } = await setup()
    const lobbyState = { ...structuredClone(enc.state), status: 'lobby' }
    const res = await db.rpc('commit_encounter_command', [
      enc.encounterId,
      randomUUID(),
      ownerId,
      'dm',
      'encounter.pause',
      'a'.repeat(64),
      2,
      null,
      'applied',
      lobbyState,
      'lobby',
      [],
      null,
    ])
    expect(res).toMatchObject({ ok: false, code: 'invalid_lifecycle' })
    expect((await row(enc.encounterId)).version).toBe('2')
  })
})

describe('player damage submission targets', () => {
  it('hidden, unrevealed and nonexistent targets are indistinguishable to players', async () => {
    const { enc, a } = await setup()
    const hidden = enc.state.creatures.find((c) => c.visibility === 'hidden')!
    const comps = [{ type: 'piercing', amount: 5 }]
    const hiddenRes = await processCommand(
      deps(),
      a,
      env(enc.encounterId, {
        kind: 'damage.submit',
        targetPublicId: hidden.publicId,
        components: comps,
      }),
    )
    const missingRes = await processCommand(
      deps(),
      a,
      env(enc.encounterId, {
        kind: 'damage.submit',
        targetPublicId: 'zzzzzzzzzzzzzzzz',
        components: comps,
      }),
    )
    expect(hiddenRes).toMatchObject({ ok: false, error: { code: 'target_not_found' } })
    expect(hiddenRes).toEqual(missingRes)
    expect((await row(enc.encounterId)).version).toBe('2')
  })

  it('players cannot attribute damage to an ally; a visible target works', async () => {
    const { enc, a, dm } = await setup()
    const visible = enc.state.creatures.find(
      (c) => c.visibility === 'visible' && c.allegiance === 'enemy',
    )!
    const comps = [{ type: 'piercing', amount: 5 }]
    const ally = enc.state.creatures.find((c) => c.allegiance === 'ally')!
    expect(
      await processCommand(
        deps(),
        a,
        env(enc.encounterId, {
          kind: 'damage.submit',
          targetPublicId: visible.publicId,
          components: comps,
          onBehalfOfAllyId: ally.id,
        }),
      ),
    ).toMatchObject({ ok: false, error: { code: 'forbidden' } })
    expect(
      await processCommand(
        deps(),
        a,
        env(enc.encounterId, {
          kind: 'damage.submit',
          targetPublicId: visible.publicId,
          components: comps,
        }),
      ),
    ).toMatchObject({ ok: true })
    const hidden = enc.state.creatures.find((c) => c.visibility === 'hidden')!
    // the DM, in contrast, may target any creature
    expect(
      await processCommand(
        deps(),
        dm,
        env(enc.encounterId, {
          kind: 'damage.submit',
          targetPublicId: hidden.publicId,
          components: comps,
        }),
      ),
    ).toMatchObject({ ok: true })
  })
})

describe('optimistic concurrency', () => {
  it('parallel commands never lose an update: each success bumps the version exactly once', async () => {
    const { enc, dm } = await setup()
    const visible = enc.state.creatures.find((c) => c.visibility === 'visible')!
    const n = 8
    const results = await Promise.all(
      Array.from({ length: n }, () =>
        processCommand(
          deps({ maxCasAttempts: 20 }),
          dm,
          env(enc.encounterId, {
            kind: 'damage.submit',
            targetPublicId: visible.publicId,
            components: [{ type: 'fire', amount: 1 }],
          }),
        ),
      ),
    )
    expect(results.every((r) => r.ok)).toBe(true)
    expect((await row(enc.encounterId)).version).toBe(String(2 + n))
    expect(await receipts(enc.encounterId)).toBe(n)
    const versions = new Set(results.map((r) => (r.ok ? r.result.encounterVersion : -1)))
    expect(versions.size).toBe(n) // every success committed a distinct version
  })

  it('without retries, losers get a recoverable version_conflict and nothing is double-applied', async () => {
    const { enc, dm } = await setup()
    const visible = enc.state.creatures.find((c) => c.visibility === 'visible')!
    const results = await Promise.all(
      Array.from({ length: 8 }, () =>
        processCommand(
          deps({ maxCasAttempts: 1 }),
          dm,
          env(enc.encounterId, {
            kind: 'damage.submit',
            targetPublicId: visible.publicId,
            components: [{ type: 'fire', amount: 1 }],
          }),
        ),
      ),
    )
    const ok = results.filter((r) => r.ok).length
    const conflicts = results.filter((r) => !r.ok)
    expect(ok).toBeGreaterThanOrEqual(1)
    for (const c of conflicts) {
      expect(c).toMatchObject({
        ok: false,
        error: { code: 'version_conflict', retryable: true, recoverable: true },
      })
    }
    expect((await row(enc.encounterId)).version).toBe(String(2 + ok))
    expect(await receipts(enc.encounterId)).toBe(ok)
  })

  it('a parallel stale advance cannot double-advance the turn', async () => {
    const { enc, dm } = await setup()
    const guard = occ(enc.state)
    const results = await Promise.all(
      Array.from({ length: 6 }, () =>
        processCommand(
          deps({ maxCasAttempts: 20 }),
          dm,
          env(enc.encounterId, { kind: 'turn.advance', expectedTurnOccurrenceId: guard }),
        ),
      ),
    )
    expect(results.every((r) => r.ok)).toBe(true)
    expect(results.filter((r) => r.ok && r.result.status === 'applied')).toHaveLength(1)
    expect(results.filter((r) => r.ok && r.result.status === 'stale_noop')).toHaveLength(5)
    const after = await row(enc.encounterId)
    expect(after.version).toBe('3')
    expect(after.state.turn.seq).toBe(enc.state.turn!.seq + 1)
  })

  it('a stale expected version is rejected by the database with the current version', async () => {
    const { enc } = await setup()
    const res = await db.rpc('commit_encounter_command', [
      enc.encounterId,
      randomUUID(),
      ownerId,
      'dm',
      'encounter.pause',
      'b'.repeat(64),
      1,
      null,
      'applied',
      { ...structuredClone(enc.state), status: 'paused' },
      'paused',
      [],
      null,
    ])
    expect(res).toMatchObject({ ok: false, code: 'version_conflict', currentVersion: 2 })
  })
})

describe('projection safety at commit time', () => {
  it('a reducer that emits a private field into a projection is rolled back entirely', async () => {
    const { enc, dm } = await setup()
    const rec = recordingStore()
    const res = await processCommand(
      deps({ reducer: leakyReducer, store: rec.store }),
      dm,
      env(enc.encounterId, { kind: 'encounter.pause' }),
    )
    expect(res).toMatchObject({ ok: false, error: { code: 'internal' } })
    expect(rec.seen.join()).toMatch(/forbidden private key/)
    expect(JSON.stringify(res)).not.toMatch(/forbidden private key/) // internals are not echoed to the client
    expect((await row(enc.encounterId)).version).toBe('2')
    expect(await receipts(enc.encounterId)).toBe(0)
    const stale = await db.admin.query(
      'select max(version) as v from public.encounter_projections where encounter_id = $1',
      [enc.encounterId],
    )
    expect(Number(stale.rows[0].v)).toBe(2)
  })

  it('a projection for the wrong version or an unknown seat is rejected', async () => {
    const { enc } = await setup()
    const bad: Reducer = (state, command, ctx) => {
      const r = toyReducer(state, command, ctx)
      if (!r.ok) return r
      return {
        ...r,
        projections: {
          public: { ...r.projections.public, version: 99 },
          seats: r.projections.seats,
        },
      }
    }
    const rec = recordingStore()
    const res = await processCommand(
      deps({ reducer: bad, store: rec.store }),
      ownerId,
      env(enc.encounterId, { kind: 'encounter.pause' }),
    )
    expect(res).toMatchObject({ ok: false, error: { code: 'internal' } })
    expect(rec.seen.join()).toMatch(/version mismatch/)
    expect((await row(enc.encounterId)).version).toBe('2')
  })
})
