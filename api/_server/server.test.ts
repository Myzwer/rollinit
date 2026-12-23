import { randomUUID } from 'node:crypto'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { MemoryEncounterStore } from '../_lib/memory-store'
import type { CommitInput } from '../_lib/ports'
import { readServerConfig } from './config'
import { createServices } from './runtime'
import { POST } from '../encounters/command'
import { GET } from '../health'
import { placeholderRaider } from '../../src/fixtures/creatures'
import { LIBRARY_RECORDS } from '../../src/fixtures/library'
import { NS, PUBLIC_IDS, fid } from '../../src/fixtures/ids'
import { ENCOUNTER_SKIRMISH_ID, P, skirmishRound1 } from '../../src/fixtures/states'
import type { Command } from '../../src/schemas/commands'

const DM = fid(NS.user, 1)
const PLAYER1 = fid(NS.user, 11)
const SERVICE_KEY = 'eyJhbGciOiJIUzI1NiJ9.eyJyb2xlIjoic2VydmljZV9yb2xlIn0.c2lnbmF0dXJl'
const URL_BASE = 'https://lorem-project.supabase.example'
const ENV = { SUPABASE_URL: URL_BASE, SUPABASE_SERVICE_ROLE_KEY: SERVICE_KEY }

const TOKENS: Record<string, { id: string; is_anonymous: boolean }> = {
  'dm-token': { id: DM, is_anonymous: false },
  'p1-token': { id: PLAYER1, is_anonymous: true },
}

/** Fake Supabase (GoTrue + PostgREST subset) backed by the in-memory store. */
function fakeSupabase(opts: { failAll?: boolean; failRest?: boolean } = {}) {
  const mem = new MemoryEncounterStore()
  mem.seed(DM, skirmishRound1, 5)
  mem.claim(ENCOUNTER_SKIRMISH_ID, PLAYER1, P.pc1)
  const library = new Map<string, { owner: string; definition: unknown; deleted: boolean }>([
    [LIBRARY_RECORDS.raider.id, { owner: DM, definition: placeholderRaider, deleted: false }],
  ])
  const calls: { url: string; headers: Record<string, string> }[] = []

  const respond = (body: unknown, status = 200) =>
    new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })

  const fetchImpl = async (input: string, init?: RequestInit): Promise<Response> => {
    const headers = Object.fromEntries(new Headers(init?.headers).entries())
    calls.push({ url: input, headers })
    if (opts.failAll) throw new TypeError('network down')
    const url = new URL(input)
    const q = url.searchParams
    const eq = (k: string) => q.get(k)?.replace(/^eq\./, '')
    if (url.pathname === '/auth/v1/user') {
      const token = headers.authorization?.replace(/^Bearer /, '') ?? ''
      if (token === 'malformed-token') return respond({ msg: 'bad_jwt' }, 400)
      if (token === 'deleted-user-token') return respond({ msg: 'user_not_found' }, 404)
      const user = TOKENS[token]
      return user ? respond(user) : respond({ msg: 'invalid' }, 401)
    }
    if (opts.failRest) return respond({ message: 'relation lorem does not exist' }, 500)
    if (headers.apikey !== SERVICE_KEY) return respond({ message: 'no' }, 401)
    switch (url.pathname) {
      case '/rest/v1/encounters': {
        const rec = await mem.load(eq('id') ?? '')
        return respond(
          rec
            ? [
                {
                  id: rec.id,
                  owner_id: rec.ownerId,
                  status: rec.status,
                  version: rec.version,
                  state: rec.state,
                  expires_at: null,
                  keep: false,
                },
              ]
            : [],
        )
      }
      case '/rest/v1/app_owner':
        return respond(eq('user_id') === DM ? [{ user_id: DM }] : [])
      case '/rest/v1/app_settings':
        return respond([])
      case '/rest/v1/encounter_participants': {
        const access = await mem.resolveActor(eq('encounter_id') ?? '', eq('user_id') ?? '')
        return respond(access?.participantId ? [{ id: access.participantId }] : [])
      }
      case '/rest/v1/encounter_command_receipts': {
        const r = await mem.findReceipt(eq('encounter_id') ?? '', eq('command_id') ?? '')
        return respond(
          r
            ? [
                {
                  actor_id: r.actorId,
                  payload_hash: r.payloadHash,
                  kind: r.kind,
                  outcome: r.outcome,
                  resulting_version: r.version,
                  result: r.result ?? null,
                },
              ]
            : [],
        )
      }
      case '/rest/v1/creatures': {
        const rec = library.get(eq('id') ?? '')
        const ok = rec && rec.owner === eq('owner_id') && !rec.deleted
        return respond(ok ? [{ definition: rec.definition }] : [])
      }
      case '/rest/v1/rpc/commit_encounter_command': {
        const a = JSON.parse(String(init?.body)) as Record<string, unknown>
        const input: CommitInput = {
          encounterId: a.p_encounter_id as string,
          commandId: a.p_command_id as string,
          actorId: a.p_actor_id as string,
          actorRole: a.p_actor_role as 'dm' | 'player',
          kind: a.p_kind as string,
          payloadHash: a.p_payload_hash as string,
          expectedVersion: a.p_expected_version as number,
          expectedTurnOccurrence: a.p_expected_turn_occurrence as string | null,
          outcome: a.p_outcome as 'applied' | 'stale_noop',
          newState: a.p_new_state as CommitInput['newState'],
          newStatus: a.p_new_status as CommitInput['newStatus'],
          projections: a.p_projections as CommitInput['projections'],
          result: a.p_result as CommitInput['result'],
        }
        const out = await mem.commit(input)
        return respond(
          out.ok ? { ...out } : { ok: false, code: out.code, currentVersion: out.currentVersion },
        )
      }
    }
    return respond({ message: 'not found' }, 404)
  }
  return { mem, library, calls, fetchImpl }
}

function post(token: string | null, command: Command, commandId: string = randomUUID()) {
  return new Request('https://app.example/api/encounters/command', {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      ...(token ? { authorization: `Bearer ${token}` } : {}),
    },
    body: JSON.stringify({ commandId, encounterId: ENCOUNTER_SKIRMISH_ID, command }),
  })
}

afterEach(() => {
  vi.unstubAllEnvs()
})

describe('server configuration', () => {
  it('requires both values and an https (or local http) URL', () => {
    expect(readServerConfig({})).toBeNull()
    expect(readServerConfig({ SUPABASE_URL: URL_BASE })).toBeNull()
    expect(readServerConfig({ ...ENV, SUPABASE_URL: 'http://lorem.example' })).toBeNull()
    expect(readServerConfig({ ...ENV, SUPABASE_URL: 'not a url' })).toBeNull()
    expect(readServerConfig({ ...ENV, SUPABASE_URL: 'http://127.0.0.1:54321' })?.supabaseUrl).toBe(
      'http://127.0.0.1:54321',
    )
    expect(readServerConfig(ENV)).toEqual({ supabaseUrl: URL_BASE, serviceRoleKey: SERVICE_KEY })
  })

  it('routes fail closed when unconfigured', async () => {
    vi.stubEnv('SUPABASE_URL', '')
    vi.stubEnv('SUPABASE_SERVICE_ROLE_KEY', '')
    const res = await POST(post('dm-token', { kind: 'encounter.pause' }))
    expect(res.status).toBe(503)
    expect(((await res.json()) as { error: { code: string } }).error.code).toBe('unavailable')
    const health = await GET(new Request('http://local/api/health'))
    expect(health.status).toBe(503)
  })
})

describe('engine command handler over fake Supabase', () => {
  it('rejects missing and invalid tokens', async () => {
    const fake = fakeSupabase()
    const handler = createServices(ENV, fake.fetchImpl)!.command
    expect((await handler(post(null, { kind: 'encounter.pause' }))).status).toBe(401)
    expect((await handler(post('forged', { kind: 'encounter.pause' }))).status).toBe(401)
  })

  it('commits a player hit and links the ledger entry to the envelope command id', async () => {
    const fake = fakeSupabase()
    const handler = createServices(ENV, fake.fetchImpl)!.command
    const commandId = randomUUID()
    const res = await handler(
      post(
        'p1-token',
        {
          kind: 'damage.submit',
          targetPublicId: PUBLIC_IDS.raider2,
          components: [{ type: 'slashing', amount: 5 }],
        },
        commandId,
      ),
    )
    expect(res.status).toBe(200)
    const body = (await res.json()) as { ok: boolean; result: { status: string } }
    expect(body.result.status).toBe('applied')
    const rec = (await fake.mem.load(ENCOUNTER_SKIRMISH_ID))!
    expect(rec.state.ledger.at(-1)?.commandId).toBe(commandId)
    const seat = fake.mem.commits.at(-1)!.projections.find((p) => p.audience === P.pc1)!
    expect(JSON.stringify(seat.projection)).toContain(commandId)
    // replaying the same request is an idempotent duplicate
    const again = await handler(
      post(
        'p1-token',
        {
          kind: 'damage.submit',
          targetPublicId: PUBLIC_IDS.raider2,
          components: [{ type: 'slashing', amount: 5 }],
        },
        commandId,
      ),
    )
    expect(((await again.json()) as { result: { status: string } }).result.status).toBe('duplicate')
  })

  it('adds a creature from the owner library only (snapshot, never client-supplied)', async () => {
    const fake = fakeSupabase()
    const handler = createServices(ENV, fake.fetchImpl)!.command
    const add: Command = {
      kind: 'creature.add',
      creatureRecordId: LIBRARY_RECORDS.raider.id,
      count: 1,
      allegiance: 'enemy',
      visibility: 'hidden',
      grouping: 'individual',
      initiative: 4,
    }
    const denied = await handler(post('p1-token', add))
    expect(((await denied.json()) as { error: { code: string } }).error.code).toBe('forbidden')
    const ok = await handler(post('dm-token', add))
    expect(ok.status).toBe(200)
    const rec = (await fake.mem.load(ENCOUNTER_SKIRMISH_ID))!
    expect(rec.state.creatures).toHaveLength(skirmishRound1.creatures.length + 1)
    fake.library.get(LIBRARY_RECORDS.raider.id)!.deleted = true
    const gone = await handler(post('dm-token', add))
    expect(((await gone.json()) as { error: { code: string } }).error.code).toBe('target_not_found')
  })

  it('never returns the service key and sends it only to Supabase', async () => {
    const fake = fakeSupabase()
    const handler = createServices(ENV, fake.fetchImpl)!.command
    const res = await handler(post('dm-token', { kind: 'encounter.pause' }))
    const text = await res.text()
    expect(text).not.toContain(SERVICE_KEY)
    expect(fake.calls.every((c) => c.url.startsWith(URL_BASE))).toBe(true)
    const rest = fake.calls.filter((c) => c.url.includes('/rest/v1/'))
    expect(rest.every((c) => c.headers.apikey === SERVICE_KEY)).toBe(true)
  })

  it('sends a non-JWT secret key only as apikey', async () => {
    const fake = fakeSupabase()
    const key = 'sb_secret_lorem_ipsum_placeholder'
    const handler = createServices(
      { SUPABASE_URL: URL_BASE, SUPABASE_SERVICE_ROLE_KEY: key },
      fake.fetchImpl,
    )!.command
    await handler(post('dm-token', { kind: 'encounter.pause' }))
    const rest = fake.calls.filter((c) => c.url.includes('/rest/v1/'))
    expect(rest.length).toBeGreaterThan(0)
    expect(
      rest.every((c) => c.headers.apikey === key && c.headers.authorization === undefined),
    ).toBe(true)
  })

  it('reports an outage as unavailable without internals', async () => {
    const fake = fakeSupabase({ failAll: true })
    const services = createServices(ENV, fake.fetchImpl)!
    const res = await services.command(post('dm-token', { kind: 'encounter.pause' }))
    expect(res.status).toBe(503)
    const text = await res.text()
    expect(text).not.toMatch(/network down|TypeError/)
    await expect(services.store.ping()).rejects.toThrow()
  })

  it('reports a database failure after sign-in as retryable unavailable', async () => {
    const fake = fakeSupabase({ failRest: true })
    const handler = createServices(ENV, fake.fetchImpl)!.command
    const res = await handler(post('dm-token', { kind: 'encounter.pause' }))
    expect(res.status).toBe(503)
    const body = (await res.json()) as { error: { code: string; retryable: boolean } }
    expect(body.error).toMatchObject({ code: 'unavailable', retryable: true })
    expect(JSON.stringify(body)).not.toContain('relation')
  })

  it('treats malformed or deleted-user tokens from GoTrue as unauthenticated (401), never 503', async () => {
    const fake = fakeSupabase()
    const handler = createServices(ENV, fake.fetchImpl)!.command
    for (const bad of ['malformed-token', 'deleted-user-token']) {
      const res = await handler(post(bad, { kind: 'encounter.pause' }))
      expect(res.status).toBe(401)
      const body = (await res.json()) as { error: { code: string } }
      expect(body.error.code).toBe('unauthenticated')
    }
  })
})
