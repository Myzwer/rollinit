import { randomUUID } from 'node:crypto'
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { dirname, join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'
import { beforeEach, describe, expect, it } from 'vitest'
import { placeholderMage } from '../../src/fixtures/creatures'
import { DEFAULT_APP_SETTINGS } from '../../src/schemas/features'
import type { AuthVerifier } from '../_lib/ports'
import { MemoryLibraryStore } from '../library/_memory-store'
import { DEFAULT_IMPORTER_LIMITS, resolveImporter, type ImporterStatus } from './_ai/config'
import {
  PROVIDER_FACTORIES,
  type CreatureExtractionProvider,
  type ExtractionRequest,
} from './_ai/provider'
import { createAiImportHandler } from './_handler'
import { POST as failClosed } from './ai-import'

const OWNER = '00000000-0000-4000-8000-00000000cc01'
const GUEST = '00000000-0000-4000-8000-00000000cc02'
const auth: AuthVerifier = {
  verify: async (req) => {
    const u = req.headers.get('x-test-user')
    if (u === 'owner') return { userId: OWNER, isAnonymous: false }
    if (u === 'guest') return { userId: GUEST, isAnonymous: true }
    return null
  },
}

/** Scripted fake provider: no network, records every call. */
function fakeProvider(outputs: (string | Error)[]) {
  const calls: ExtractionRequest[] = []
  const provider: CreatureExtractionProvider = {
    id: 'fake',
    async extract(req) {
      calls.push(req)
      const next = outputs.shift() ?? new Error('no more outputs')
      if (next instanceof Error) throw next
      return { outputText: next, usage: { inputTokens: 100, outputTokens: 50 } }
    },
  }
  return { provider, calls }
}

let store: MemoryLibraryStore
beforeEach(async () => {
  store = new MemoryLibraryStore()
  store.addOwner(OWNER)
  await store.putSettings(OWNER, { ...DEFAULT_APP_SETTINGS, aiImporter: { enabled: true } })
})

function handlerWith(importer: ImporterStatus) {
  return createAiImportHandler(
    {
      store,
      importer,
      instructions: 'INSTRUCTIONS',
      now: () => new Date().toISOString(),
      newId: randomUUID,
    },
    auth,
  )
}
const ready = (provider: CreatureExtractionProvider): ImporterStatus => ({
  status: 'ready',
  provider,
  limits: DEFAULT_IMPORTER_LIMITS,
})

async function post(handle: (r: Request) => Promise<Response>, body: unknown, user = 'owner') {
  const res = await handle(
    new Request('http://local/api/creatures/ai-import', {
      method: 'POST',
      headers: { 'x-test-user': user },
      body: JSON.stringify(body),
    }),
  )
  return { status: res.status, body: (await res.json()) as TestBody }
}

interface TestBody {
  ok: boolean
  value: { attempts: number } & Record<string, unknown>
  error: { code: string; message: string; issues: { path: string; message: string }[] }
}

describe('importer configuration', () => {
  it('ships no provider implementation and the endpoint is disabled', async () => {
    expect(Object.keys(PROVIDER_FACTORIES)).toEqual([])
    const res = failClosed(new Request('http://local', { method: 'POST' }))
    expect(res.status).toBe(403)
    expect(((await res.json()) as TestBody).error.code).toBe('feature_disabled')
  })

  it('stays unconfigured without a registered provider and key', () => {
    const factory = () => fakeProvider([]).provider
    expect(resolveImporter({})).toEqual({ status: 'unconfigured', reason: 'no_provider' })
    expect(resolveImporter({ IMPORTER_PROVIDER: 'any', IMPORTER_API_KEY: 'k' })).toEqual({
      status: 'unconfigured',
      reason: 'unknown_provider',
    })
    expect(resolveImporter({ IMPORTER_PROVIDER: 'toString', IMPORTER_API_KEY: 'k' })).toMatchObject(
      {
        reason: 'unknown_provider',
      },
    )
    expect(resolveImporter({ IMPORTER_PROVIDER: 'fake' }, { fake: factory })).toEqual({
      status: 'unconfigured',
      reason: 'missing_key',
    })
    expect(
      resolveImporter({ IMPORTER_PROVIDER: 'fake', IMPORTER_API_KEY: 'k' }, { fake: factory })
        .status,
    ).toBe('ready')
  })
})

describe('AI import handler', () => {
  it('is disabled when unconfigured, even with the setting on, and never calls anything', async () => {
    const r = await post(handlerWith({ status: 'unconfigured', reason: 'no_provider' }), {
      sourceText: 'Lorem',
    })
    expect(r.body.error).toMatchObject({ code: 'feature_disabled' })
    expect(await store.listCreatures(OWNER)).toEqual([])
  })

  it('is disabled when the owner turned it off, without calling the provider', async () => {
    await store.putSettings(OWNER, DEFAULT_APP_SETTINGS)
    const { provider, calls } = fakeProvider([JSON.stringify(placeholderMage)])
    const r = await post(handlerWith(ready(provider)), { sourceText: 'Lorem' })
    expect(r.body.error.message).toContain('turned off in Settings')
    expect(calls).toHaveLength(0)
  })

  it('is owner-only', async () => {
    const { provider, calls } = fakeProvider([JSON.stringify(placeholderMage)])
    expect((await post(handlerWith(ready(provider)), { sourceText: 'x' }, 'guest')).status).toBe(
      403,
    )
    expect((await post(handlerWith(ready(provider)), { sourceText: 'x' }, 'nobody')).status).toBe(
      401,
    )
    expect(calls).toHaveLength(0)
  })

  it('saves a valid result through the shared pipeline, keeping source only on request', async () => {
    const { provider, calls } = fakeProvider([JSON.stringify(placeholderMage)])
    const r = await post(handlerWith(ready(provider)), {
      sourceText: 'Lorem ipsum stat block',
      keepSource: true,
    })
    expect(r.body.ok).toBe(true)
    expect(r.body.value).toMatchObject({
      attempts: 1,
      usage: { inputTokens: 100, outputTokens: 50 },
    })
    expect(calls[0]).toEqual({ instructions: 'INSTRUCTIONS', sourceText: 'Lorem ipsum stat block' })
    const [saved] = await store.listCreatures(OWNER)
    expect(saved!.definition.name).toBe(placeholderMage.name)
    expect(saved!.privateSourceText).toBe('Lorem ipsum stat block')
  })

  it('makes at most one repair attempt with validator errors, then saves nothing', async () => {
    const bad = JSON.stringify({ ...placeholderMage, run: 'eval("x")' })
    const { provider, calls } = fakeProvider([bad, bad, JSON.stringify(placeholderMage)])
    const r = await post(handlerWith(ready(provider)), { sourceText: 'Lorem' })
    expect(r.body.error.code).toBe('invalid_command')
    expect(r.body.error.issues[0]?.message).toContain('"run"')
    expect(calls).toHaveLength(2)
    expect(calls[1]!.repair!.errors[0]!.message).toContain('"run"')
    expect(await store.listCreatures(OWNER)).toEqual([])
  })

  it('repairs once successfully', async () => {
    const { provider } = fakeProvider(['not json', JSON.stringify(placeholderMage)])
    const r = await post(handlerWith(ready(provider)), { sourceText: 'Lorem' })
    expect(r.body.value.attempts).toBe(2)
    expect(await store.listCreatures(OWNER)).toHaveLength(1)
  })

  it('enforces source size before calling the provider and reports provider failures', async () => {
    const { provider, calls } = fakeProvider([new Error('boom')])
    const big = await post(handlerWith(ready(provider)), { sourceText: 'x'.repeat(30_001) })
    expect(big.body.error.message).toContain('too long')
    expect(calls).toHaveLength(0)
    const down = await post(handlerWith(ready(provider)), { sourceText: 'Lorem' })
    expect(down.body.error.code).toBe('unavailable')
    expect(down.body.error.message).not.toContain('boom')
    expect(await store.listCreatures(OWNER)).toEqual([])
  })
})

describe('isolation from live combat and the browser', () => {
  const root = join(dirname(fileURLToPath(import.meta.url)), '../..')
  const walk = (dir: string): string[] =>
    readdirSync(dir).flatMap((name) => {
      const p = join(dir, name)
      return statSync(p).isDirectory() ? walk(p) : [p]
    })

  it('no live-combat or client code imports the AI importer', () => {
    const live = [
      'api/encounters',
      'api/_lib',
      'src/domain',
      'src/features/dm-console',
      'src/features/player',
      'src/lib',
    ]
    const offenders = live
      .flatMap((d) => walk(join(root, d)))
      .filter((f) => /\.(ts|vue)$/.test(f))
      .filter((f) => /creatures\/_ai|api\/creatures/.test(readFileSync(f, 'utf8')))
      .map((f) => relative(root, f))
    expect(offenders).toEqual([])
  })

  it('client code never references importer credentials', () => {
    const offenders = walk(join(root, 'src'))
      .filter((f) => /\.(ts|vue)$/.test(f) && !f.endsWith('.test.ts'))
      .filter((f) => /IMPORTER_API_KEY|IMPORTER_PROVIDER/.test(readFileSync(f, 'utf8')))
    expect(offenders).toEqual([])
  })
})
