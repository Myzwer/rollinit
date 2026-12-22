import { randomUUID } from 'node:crypto'
import { beforeEach, describe, expect, it } from 'vitest'
import { skirmishRound1 } from '../../src/fixtures/states'
import { toyReducer } from '../../tests/support/toy-reducer'
import { createCommandHandler } from './handlers'
import { MemoryEncounterStore } from './memory-store'
import { processCommand } from './pipeline'
import type { PipelineDeps } from './ports'

/** Fast, DB-free pipeline checks. The authoritative proofs run against Postgres (supabase/tests). */

const OWNER = '00000000-0000-4000-8000-00000000aa01'
const PLAYER_A = '00000000-0000-4000-8000-00000000aa02'
const PLAYER_B = '00000000-0000-4000-8000-00000000aa03'
const STRANGER = '00000000-0000-4000-8000-00000000aa04'

let store: MemoryEncounterStore
let deps: PipelineDeps
let encounterId: string
let currentOccurrence: string

beforeEach(() => {
  store = new MemoryEncounterStore()
  const state = structuredClone(skirmishRound1)
  const pa = state.participants[0]!
  const slot = state.slots.find((s) => s.kind === 'participant' && s.participantId === pa.id)!
  state.turn = { ...state.turn!, slotId: slot.id, endedAt: null }
  store.seed(OWNER, state)
  store.claim(state.encounterId, PLAYER_A, state.participants[0]!.id)
  store.claim(state.encounterId, PLAYER_B, state.participants[1]!.id)
  encounterId = state.encounterId
  currentOccurrence = state.turn.occurrenceId
  deps = {
    store,
    reducer: toyReducer,
    now: () => new Date().toISOString(),
    newId: randomUUID,
    newPublicId: () => randomUUID().replace(/-/g, '').slice(0, 16),
  }
})

const env = (command: unknown, commandId = randomUUID()) => ({ commandId, encounterId, command })

describe('processCommand', () => {
  it('requires identity and hides encounter existence from non-members', async () => {
    expect(await processCommand(deps, null, env({ kind: 'encounter.pause' }))).toMatchObject({
      error: { code: 'unauthenticated' },
    })
    const a = await processCommand(deps, STRANGER, env({ kind: 'encounter.pause' }))
    const b = await processCommand(deps, STRANGER, {
      ...env({ kind: 'encounter.pause' }),
      encounterId: randomUUID(),
    })
    expect(a).toEqual(b)
  })

  it('enforces roles from trusted membership, not from the request', async () => {
    const forged = { ...env({ kind: 'encounter.pause' }), role: 'dm', actor: 'dm' }
    expect(await processCommand(deps, PLAYER_A, forged)).toMatchObject({
      error: { code: 'invalid_command' },
    })
    expect(await processCommand(deps, PLAYER_A, env({ kind: 'encounter.pause' }))).toMatchObject({
      error: { code: 'forbidden' },
    })
    expect(
      await processCommand(
        deps,
        OWNER,
        env({ kind: 'turn.end_mine', expectedTurnOccurrenceId: currentOccurrence }),
      ),
    ).toMatchObject({ error: { code: 'forbidden' } })
    expect(store.commits).toHaveLength(0)
  })

  it('only the active seat can end the turn', async () => {
    const cmd = { kind: 'turn.end_mine', expectedTurnOccurrenceId: currentOccurrence }
    expect(await processCommand(deps, PLAYER_B, env(cmd))).toMatchObject({
      error: { code: 'not_active_turn' },
    })
    expect(await processCommand(deps, PLAYER_A, env(cmd))).toMatchObject({
      ok: true,
      result: { status: 'applied' },
    })
  })

  it('turns a stale occurrence into a safe no-op and replays are stable', async () => {
    const guard = { kind: 'turn.advance', expectedTurnOccurrenceId: currentOccurrence }
    expect(await processCommand(deps, OWNER, env(guard))).toMatchObject({
      ok: true,
      result: { status: 'applied' },
    })
    const id = randomUUID()
    expect(await processCommand(deps, OWNER, env(guard, id))).toMatchObject({
      ok: true,
      result: { status: 'stale_noop' },
    })
    expect(await processCommand(deps, OWNER, env(guard, id))).toMatchObject({
      ok: true,
      result: { status: 'duplicate' },
    })
    expect(store.commits).toHaveLength(1)
  })

  it('is idempotent and rejects command-id reuse', async () => {
    const id = randomUUID()
    const first = await processCommand(deps, OWNER, env({ kind: 'encounter.pause' }, id))
    const again = await processCommand(deps, OWNER, env({ kind: 'encounter.pause' }, id))
    expect(first).toMatchObject({ ok: true, result: { status: 'applied' } })
    expect(again).toMatchObject({ ok: true, result: { status: 'duplicate' } })
    expect(await processCommand(deps, OWNER, env({ kind: 'encounter.resume' }, id))).toMatchObject({
      error: { code: 'command_id_reused' },
    })
  })

  it('treats hidden and unknown targets identically for players', async () => {
    const hidden = skirmishRound1.creatures.find((c) => c.visibility === 'hidden')!
    const comps = [{ type: 'fire', amount: 3 }]
    const h = await processCommand(
      deps,
      PLAYER_A,
      env({ kind: 'damage.submit', targetPublicId: hidden.publicId, components: comps }),
    )
    const m = await processCommand(
      deps,
      PLAYER_A,
      env({ kind: 'damage.submit', targetPublicId: 'zzzzzzzzzzzzzzzz', components: comps }),
    )
    expect(h).toMatchObject({ error: { code: 'target_not_found' } })
    expect(h).toEqual(m)
  })

  it('retries a lost CAS race a bounded number of times then reports a recoverable conflict', async () => {
    const racing = {
      load: store.load.bind(store),
      findReceipt: store.findReceipt.bind(store),
      resolveActor: store.resolveActor.bind(store),
      commit: async () => ({
        ok: false as const,
        code: 'version_conflict' as const,
        currentVersion: 9,
      }),
    }
    const res = await processCommand(
      { ...deps, store: racing, maxCasAttempts: 3 },
      OWNER,
      env({ kind: 'encounter.pause' }),
    )
    expect(res).toMatchObject({
      ok: false,
      error: { code: 'version_conflict', retryable: true, currentVersion: 9 },
    })
  })

  it('never leaks internals when a collaborator throws', async () => {
    const broken = {
      load: async () => {
        throw new Error('connection string postgres://secret@host')
      },
      resolveActor: store.resolveActor.bind(store),
      findReceipt: store.findReceipt.bind(store),
      commit: store.commit.bind(store),
    }
    const res = await processCommand(
      { ...deps, store: broken },
      OWNER,
      env({ kind: 'encounter.pause' }),
    )
    expect(res).toMatchObject({ ok: false, error: { code: 'internal' } })
    expect(JSON.stringify(res)).not.toContain('secret')
  })
})

describe('HTTP handler', () => {
  const auth = {
    verify: async (req: Request) =>
      req.headers.get('authorization') === 'Bearer owner'
        ? { userId: OWNER, isAnonymous: false }
        : null,
  }
  const post = (body: unknown, headers: Record<string, string> = {}) =>
    new Request('http://localhost/api/encounters/command', {
      method: 'POST',
      body: typeof body === 'string' ? body : JSON.stringify(body),
      headers,
    })

  it('401 without a verified identity; never reads the body first', async () => {
    const handle = createCommandHandler(deps, auth)
    expect((await handle(post(env({ kind: 'encounter.pause' })))).status).toBe(401)
  })

  it('400 on invalid JSON, 405-ish on wrong method, 200 on success, no-store caching', async () => {
    const handle = createCommandHandler(deps, auth)
    const bad = await handle(post('{not json', { authorization: 'Bearer owner' }))
    expect(bad.status).toBe(400)
    const wrongMethod = await handle(new Request('http://localhost/x', { method: 'GET' }))
    expect(wrongMethod.status).toBe(400)
    const ok = await handle(
      post(env({ kind: 'encounter.pause' }), { authorization: 'Bearer owner' }),
    )
    expect(ok.status).toBe(200)
    expect(ok.headers.get('cache-control')).toBe('no-store')
    expect(await ok.json()).toMatchObject({ ok: true })
  })

  it('rejects oversized bodies', async () => {
    const handle = createCommandHandler(deps, auth)
    const res = await handle(post('x'.repeat(70_000), { authorization: 'Bearer owner' }))
    expect(res.status).toBe(400)
  })
})
