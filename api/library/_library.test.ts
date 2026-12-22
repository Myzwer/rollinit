import { randomUUID } from 'node:crypto'
import { beforeEach, describe, expect, it } from 'vitest'
import { placeholderMage, placeholderRaider } from '../../src/fixtures/creatures'
import { LIBRARY_RECORDS, PARTY_ROSTER, PREPARED_SKIRMISH } from '../../src/fixtures/library'
import type { ExportEnvelopeV1, ImportPlan } from '../../src/schemas/export'
import { DEFAULT_APP_SETTINGS } from '../../src/schemas/features'
import type { CreatureRecordV1, PreparedEncounterV1 } from '../../src/schemas/library'
import type { AuthVerifier, VerifiedIdentity } from '../_lib/ports'
import { createLibraryHandler } from './_handler'
import { MemoryLibraryStore } from './_memory-store'
import { POST as failClosed } from './index'

const OWNER = '00000000-0000-4000-8000-00000000bb01'
const GUEST = '00000000-0000-4000-8000-00000000bb02'
const STRANGER = '00000000-0000-4000-8000-00000000bb03'
const NOW = '2026-12-22T12:00:00.000Z'

const identities: Record<string, VerifiedIdentity> = {
  owner: { userId: OWNER, isAnonymous: false },
  guest: { userId: GUEST, isAnonymous: true },
  stranger: { userId: STRANGER, isAnonymous: false },
}
const auth: AuthVerifier = {
  verify: async (req) => identities[req.headers.get('x-test-user') ?? ''] ?? null,
}

let store: MemoryLibraryStore
let handle: (req: Request) => Promise<Response>

beforeEach(() => {
  store = new MemoryLibraryStore()
  store.addOwner(OWNER)
  handle = createLibraryHandler({ store, now: () => NOW, newId: randomUUID }, auth)
})

async function call(body: unknown, user = 'owner') {
  const res = await handle(
    new Request('http://local/api/library', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-test-user': user },
      body: typeof body === 'string' ? body : JSON.stringify(body),
    }),
  )
  return { status: res.status, body: (await res.json()) as TestBody }
}

interface TestBody {
  ok: boolean
  value: unknown
  error: { code: string; message: string; issues: { path: string; message: string }[] }
}

const value = async <T>(body: unknown): Promise<T> => {
  const r = await call(body)
  expect(r.body, JSON.stringify(r.body)).toMatchObject({ ok: true })
  return r.body.value as T
}

describe('authorization', () => {
  it('fails closed when the server is not configured', async () => {
    const res = await failClosed(new Request('http://local/api/library', { method: 'POST' }))
    expect(res.status).toBe(503)
  })

  it('rejects unauthenticated callers, anonymous guests and signed-in non-owners', async () => {
    expect((await call({ op: 'creatures.list' }, 'nobody')).status).toBe(401)
    expect((await call({ op: 'creatures.list' }, 'guest')).body.error.code).toBe('forbidden')
    expect((await call({ op: 'export' }, 'stranger')).body.error.code).toBe('forbidden')
    expect((await call({ op: 'creatures.import', source: placeholderMage }, 'guest')).status).toBe(
      403,
    )
    expect(await store.listCreatures(GUEST)).toEqual([])
  })

  it('rejects non-POST, malformed bodies, unknown ops and oversized requests', async () => {
    const get = await handle(
      new Request('http://local/api/library', { headers: { 'x-test-user': 'owner' } }),
    )
    expect(get.status).toBe(400)
    expect((await call('{nope')).body.error.code).toBe('invalid_command')
    expect((await call({ op: 'creatures.drop_all' })).body.error.code).toBe('invalid_command')
    expect((await call({ op: 'creatures.list', extra: 1 })).body.error.code).toBe('invalid_command')
    const huge = await call({ op: 'creatures.import', source: 'x'.repeat(4 * 1024 * 1024) })
    expect(huge.body.error.message).toBe('Request too large.')
  })
})

describe('creature import and editing', () => {
  it('saves a valid import automatically with its schema version and lists it', async () => {
    const rec = await value<CreatureRecordV1>({
      op: 'creatures.import',
      source: JSON.stringify(placeholderMage),
      privateSourceText: 'Lorem ipsum source.',
    })
    expect(rec.definition.schemaVersion).toBe(1)
    expect(rec.privateSourceText).toBe('Lorem ipsum source.')
    const list = await value<CreatureRecordV1[]>({ op: 'creatures.list' })
    expect(list.map((c) => c.id)).toEqual([rec.id])
  })

  it('never partially saves an invalid import and returns path-addressed issues', async () => {
    const bad = { ...placeholderMage, hp: { average: 0 }, unknownField: true }
    const r = await call({ op: 'creatures.import', source: bad })
    expect(r.status).toBe(400)
    expect(r.body.error.issues.length).toBeGreaterThan(0)
    expect(r.body.error.message).toContain('Nothing was saved')
    const v2 = await call({
      op: 'creatures.import',
      source: { ...placeholderMage, schemaVersion: 2 },
    })
    expect(v2.body.error.issues[0]?.path).toBe('schemaVersion')
    expect(await store.listCreatures(OWNER)).toEqual([])
  })

  it('edits through the same validator and keeps the original on failure', async () => {
    const rec = await value<CreatureRecordV1>({ op: 'creatures.import', source: placeholderRaider })
    const bad = await call({
      op: 'creatures.update',
      id: rec.id,
      definition: { ...placeholderRaider, ac: { value: 999 } },
    })
    expect(bad.body.error.code).toBe('invalid_command')
    expect((await store.getCreature(OWNER, rec.id))!.definition.ac.value).toBe(14)

    const good = await value<CreatureRecordV1>({
      op: 'creatures.update',
      id: rec.id,
      definition: { ...placeholderRaider, dmNote: 'Lorem ipsum note.' },
      privateSourceText: 'Lorem',
    })
    expect(good.definition.dmNote).toBe('Lorem ipsum note.')
    expect(good.createdAt).toBe(rec.createdAt)
    expect(good.privateSourceText).toBe('Lorem')
    const cleared = await value<CreatureRecordV1>({
      op: 'creatures.update',
      id: rec.id,
      definition: good.definition,
    })
    expect(cleared).not.toHaveProperty('privateSourceText')

    const missing = await call({
      op: 'creatures.update',
      id: randomUUID(),
      definition: placeholderRaider,
    })
    expect(missing.body.error.code).toBe('target_not_found')
  })

  it('soft-deletes without touching prepared encounter snapshots', async () => {
    const rec = await value<CreatureRecordV1>({ op: 'creatures.import', source: placeholderRaider })
    const encounter: PreparedEncounterV1 = {
      ...PREPARED_SKIRMISH,
      creatures: PREPARED_SKIRMISH.creatures.map((c) => ({ ...c, creatureId: rec.id })),
    }
    await value({ op: 'prepared.save', encounter })
    await value({ op: 'creatures.delete', id: rec.id })

    expect(await value<CreatureRecordV1[]>({ op: 'creatures.list' })).toEqual([])
    expect((await store.getCreature(OWNER, rec.id))!.deletedAt).toBe(NOW)
    const [saved] = await value<PreparedEncounterV1[]>({ op: 'prepared.list' })
    expect(saved!.creatures.map((c) => c.snapshot)).toEqual(
      encounter.creatures.map((c) => c.snapshot),
    )
    expect((await call({ op: 'creatures.delete', id: rec.id })).body.error.code).toBe(
      'target_not_found',
    )
  })
})

describe('roster, prepared encounters and settings', () => {
  it('stores display identities only and rejects sheet data', async () => {
    const pc = await value<{ id: string }>({
      op: 'party.save',
      characterName: 'Character One',
      playerName: 'John LastName',
    })
    const withHp = await call({ op: 'party.save', characterName: 'Character Two', hp: 30 })
    expect(withHp.body.error.code).toBe('invalid_command')
    const renamed = await value<{ id: string; characterName: string }>({
      op: 'party.save',
      id: pc.id,
      characterName: 'Character Uno',
    })
    expect(renamed).toMatchObject({ id: pc.id, characterName: 'Character Uno' })
    expect(
      (await call({ op: 'party.save', id: randomUUID(), characterName: 'X' })).body.error.code,
    ).toBe('target_not_found')
    await value({ op: 'party.delete', id: pc.id })
    expect(await value<unknown[]>({ op: 'party.list' })).toEqual([])
  })

  it('validates prepared encounters and preserves the first createdAt', async () => {
    const first = await value<PreparedEncounterV1>({
      op: 'prepared.save',
      encounter: PREPARED_SKIRMISH,
    })
    expect(first.updatedAt).toBe(NOW)
    const again = await value<PreparedEncounterV1>({
      op: 'prepared.save',
      encounter: { ...PREPARED_SKIRMISH, createdAt: '2030-01-01T00:00:00.000Z', name: 'Renamed' },
    })
    expect(again.createdAt).toBe(PREPARED_SKIRMISH.createdAt)
    expect(again.name).toBe('Renamed')

    const dupInstance = structuredClone(PREPARED_SKIRMISH)
    dupInstance.creatures[1]!.instances[1]!.instanceId =
      dupInstance.creatures[1]!.instances[0]!.instanceId
    const bad = await call({ op: 'prepared.save', encounter: dupInstance })
    expect(bad.body.error.issues[0]?.message).toContain('Duplicate id')
  })

  it('returns defaults until settings are saved and validates them', async () => {
    expect(await value({ op: 'settings.get' })).toEqual(DEFAULT_APP_SETTINGS)
    const bad = await call({
      op: 'settings.save',
      settings: { ...DEFAULT_APP_SETTINGS, aiImporter: { enabled: true, apiKey: 'sk-x' } },
    })
    expect(bad.body.error.code).toBe('invalid_command')
    const next = { ...DEFAULT_APP_SETTINGS, aiImporter: { enabled: true } }
    expect(await value({ op: 'settings.save', settings: next })).toEqual(next)
  })
})

describe('export and restore', () => {
  async function seed() {
    for (const rec of Object.values(LIBRARY_RECORDS)) await store.putCreature(OWNER, rec)
    for (const pc of PARTY_ROSTER) await store.putParty(OWNER, pc)
    await store.putPrepared(OWNER, PREPARED_SKIRMISH)
  }

  it('exports only persistent prep data with no credentials or deleted records', async () => {
    await seed()
    await store.putCreature(OWNER, { ...LIBRARY_RECORDS.shade, deletedAt: NOW })
    const env = await value<ExportEnvelopeV1>({ op: 'export' })
    expect(env).toMatchObject({ format: 'rollinit-export', schemaVersion: 1, exportedAt: NOW })
    expect(env.creatures.map((c) => c.id)).not.toContain(LIBRARY_RECORDS.shade.id)
    expect(env.party).toHaveLength(PARTY_ROSTER.length)
    const keys = new Set<string>()
    JSON.stringify(env, (k, v) => (keys.add(k), v))
    for (const k of keys) {
      expect(k).not.toMatch(/(api_?key|token|password|secret|service_?role|owner_?id|email)$/i)
    }
  })

  it('plans without writing, then skips conflicts by default', async () => {
    await seed()
    const env = await value<ExportEnvelopeV1>({ op: 'export' })
    const fresh = { ...LIBRARY_RECORDS.raider, id: randomUUID() }
    const backup = { ...env, creatures: [...env.creatures, fresh] }

    const plan = await value<ImportPlan>({ op: 'restore.plan', envelope: backup, policy: 'skip' })
    expect(plan).toMatchObject({ create: 1, skip: 5 + 4 + 1, replace: 0 })
    expect(plan.conflicts).toHaveLength(10)
    expect(await store.getCreature(OWNER, fresh.id)).toBeNull()

    await value({ op: 'restore.apply', envelope: backup, policy: 'skip' })
    expect(await store.getCreature(OWNER, fresh.id)).not.toBeNull()
  })

  it('replace overwrites records and restores settings', async () => {
    await seed()
    const env = await value<ExportEnvelopeV1>({ op: 'export' })
    const changed: ExportEnvelopeV1 = {
      ...env,
      settings: { ...env.settings, aiImporter: { enabled: true } },
      party: env.party.map((p) => ({ ...p, characterName: `${p.characterName} (restored)` })),
    }
    await store.putParty(OWNER, { ...PARTY_ROSTER[0]!, characterName: 'Local edit' })
    const plan = await value<ImportPlan>({
      op: 'restore.apply',
      envelope: changed,
      policy: 'replace',
    })
    expect(plan.replace).toBe(5 + 4 + 1)
    const party = await store.listParty(OWNER)
    expect(party.every((p) => p.characterName.endsWith('(restored)'))).toBe(true)
    expect((await store.getSettings(OWNER))!.aiImporter.enabled).toBe(true)
  })

  it('import_as_copy adds copies and re-points restored encounters at the copies', async () => {
    await seed()
    const env = await value<ExportEnvelopeV1>({ op: 'export' })
    const plan = await value<ImportPlan>({
      op: 'restore.apply',
      envelope: env,
      policy: 'import_as_copy',
    })
    expect(plan).toMatchObject({ create: 10, skip: 0, replace: 0 })
    expect(await store.listCreatures(OWNER)).toHaveLength(10)
    const encounters = await store.listPrepared(OWNER)
    expect(encounters).toHaveLength(2)
    const copy = encounters.find((e) => e.id !== PREPARED_SKIRMISH.id)!
    const creatureIds = new Set(Object.values(LIBRARY_RECORDS).map((c) => c.id))
    const partyIds = new Set(PARTY_ROSTER.map((p) => p.id))
    for (const c of copy.creatures) expect(creatureIds.has(c.creatureId)).toBe(false)
    for (const p of copy.participants) {
      if (p.kind === 'roster') expect(partyIds.has(p.partyCharacterId)).toBe(false)
    }
    expect(await store.getSettings(OWNER)).toBeNull()
  })

  it('rejects invalid or wrong-version backups and writes nothing', async () => {
    const env = {
      format: 'rollinit-export',
      schemaVersion: 1,
      exportedAt: NOW,
      settings: DEFAULT_APP_SETTINGS,
      creatures: [{ ...LIBRARY_RECORDS.raider, definition: { ...placeholderRaider, hp: {} } }],
      party: PARTY_ROSTER,
      preparedEncounters: [],
    }
    const bad = await call({ op: 'restore.apply', envelope: env, policy: 'replace' })
    expect(bad.body.error.code).toBe('invalid_command')
    expect(await store.listParty(OWNER)).toEqual([])
    const v2 = await call({
      op: 'restore.plan',
      envelope: { ...env, schemaVersion: 2 },
      policy: 'skip',
    })
    expect(v2.body.error.message).toContain('Unsupported backup version')
    const other = await call({ op: 'restore.plan', envelope: { hello: 1 }, policy: 'skip' })
    expect(other.body.error.message).toContain('not a Rollinit backup')
  })

  it('reports a storage failure without a partial restore', async () => {
    await seed()
    const env = await value<ExportEnvelopeV1>({ op: 'export' })
    const before = await store.listCreatures(OWNER)
    store.failNextRestore = true
    const r = await call({ op: 'restore.apply', envelope: env, policy: 'import_as_copy' })
    expect(r.status).toBe(500)
    expect(r.body.error.message).toContain('Nothing was changed')
    expect(await store.listCreatures(OWNER)).toEqual(before)
  })
})
