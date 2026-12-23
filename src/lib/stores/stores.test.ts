import { createPinia, setActivePinia } from 'pinia'
import { beforeEach, describe, expect, it } from 'vitest'
import { createMockAdapters, type MockControl } from '../adapters/mock'
import { resetAdapters, setAdapters } from '../adapters/registry'
import type { Adapters } from '../adapters/types'
import { useConnectionStore } from './connection'
import { useSnapshotStore } from './snapshot'

let adapters: Adapters
let control: MockControl

beforeEach(() => {
  setActivePinia(createPinia())
  const mock = createMockAdapters({ role: 'dm', scenario: 'skirmishRound2' })
  adapters = mock.adapters
  control = mock.control
  setAdapters(adapters)
})

const encounterId = () =>
  adapters.snapshots.fetch('x').then((r) => (r.ok ? r.value.encounterId : ''))

describe('snapshot store', () => {
  it('loads the authorized snapshot and tracks its version', async () => {
    const store = useSnapshotStore()
    await store.connect(await encounterId())
    expect(store.snapshot?.role).toBe('dm')
    expect(store.version).toBe(control.version())
  })

  it('applies snapshots monotonically: equal or older versions are ignored', async () => {
    const store = useSnapshotStore()
    await store.connect(await encounterId())
    const current = store.snapshot!
    expect(store.apply({ ...current, version: current.version - 1 })).toBe(false)
    expect(store.apply({ ...current })).toBe(false)
    expect(store.apply({ ...current, version: current.version + 1 })).toBe(true)
    expect(store.version).toBe(current.version + 1)
  })

  it('refetches on a newer projection signal, ignores stale signals', async () => {
    const store = useSnapshotStore()
    const id = await encounterId()
    await store.connect(id)
    const before = store.version
    control.emit({ encounterId: id, scope: 'projection', version: before }) // not newer
    await store.refresh()
    expect(store.version).toBe(before)
    control.commit() // server commit -> signal -> refetch
    await store.refresh()
    expect(store.version).toBe(before + 1)
  })

  it('ignores signals for another encounter', async () => {
    const store = useSnapshotStore()
    const id = await encounterId()
    await store.connect(id)
    let fetches = 0
    const original = adapters.snapshots.fetch
    adapters.snapshots.fetch = async (e) => {
      fetches++
      return original(e)
    }
    control.emit({
      encounterId: '00000000-0000-4000-8000-00000000ffff',
      scope: 'projection',
      version: 999,
    })
    await Promise.resolve()
    expect(fetches).toBe(0)
  })

  it('a slow, older response can never roll the UI back', async () => {
    const store = useSnapshotStore()
    const id = await encounterId()
    await store.connect(id)
    const fresh = store.snapshot!
    const older = { ...fresh, version: fresh.version - 5 }
    adapters.snapshots.fetch = async () => ({ ok: true, value: older })
    await store.refresh()
    expect(store.version).toBe(fresh.version)
  })

  it('coalesces a burst of signals into at most one extra fetch', async () => {
    const store = useSnapshotStore()
    const id = await encounterId()
    await store.connect(id)
    let fetches = 0
    const original = adapters.snapshots.fetch
    adapters.snapshots.fetch = async (e) => {
      fetches++
      await new Promise((r) => setTimeout(r, 5))
      return original(e)
    }
    for (let i = 0; i < 6; i++) control.commit()
    await store.refresh()
    await new Promise((r) => setTimeout(r, 30))
    expect(fetches).toBeLessThanOrEqual(2)
    expect(store.version).toBe(control.version())
  })

  it('refetches after the connection recovers (no event replay)', async () => {
    const store = useSnapshotStore()
    const id = await encounterId()
    await store.connect(id)
    control.setConnection('reconnecting')
    control.commit() // missed while reconnecting? signal arrives but we also refetch on recovery
    const v = control.version()
    control.setConnection('live')
    await store.refresh()
    expect(store.version).toBe(v)
  })

  it('resets connection status to connecting on disconnect so prep screens do not show a stale banner', async () => {
    const store = useSnapshotStore()
    const connection = useConnectionStore()
    await store.connect(await encounterId())
    control.setConnection('reconnecting')
    expect(connection.status).toBe('reconnecting')
    store.disconnect()
    expect(connection.status).toBe('connecting')
  })

  it('surfaces fetch errors without discarding the last good snapshot', async () => {
    const store = useSnapshotStore()
    await store.connect(await encounterId())
    const good = store.snapshot
    adapters.snapshots.fetch = async () => ({
      ok: false,
      error: { code: 'unavailable', message: 'x', retryable: true, recoverable: true },
    })
    await store.refresh()
    expect(store.error?.code).toBe('unavailable')
    expect(store.snapshot).toEqual(good)
  })

  it('disconnect clears the snapshot and stops listening', async () => {
    const store = useSnapshotStore()
    const id = await encounterId()
    await store.connect(id)
    store.disconnect()
    expect(store.snapshot).toBeNull()
    control.commit()
    expect(store.snapshot).toBeNull()
  })
})

describe('connection store', () => {
  it('blocks writes whenever the connection is not live', () => {
    const c = useConnectionStore()
    for (const s of ['connecting', 'reconnecting', 'offline', 'backend_unavailable'] as const) {
      c.set(s)
      expect(c.writesAllowed, s).toBe(false)
      expect(c.message.length).toBeGreaterThan(0)
    }
    c.set('live')
    expect(c.writesAllowed).toBe(true)
  })
})

describe('mock adapters honor the real contracts', () => {
  it('player snapshots validate against the strict PlayerSnapshot schema and hold no private data', async () => {
    const { adapters: a } = createMockAdapters({ role: 'player', scenario: 'skirmishRound2' })
    const res = await a.snapshots.fetch('x')
    expect(res.ok).toBe(true)
    if (res.ok && res.value.role === 'player') {
      const text = JSON.stringify(res.value)
      expect(text).not.toMatch(/"(hp|maxHp|dmLabel|definitions|ledger)"\s*:/)
    }
  })

  it('commands: role, lifecycle and idempotency are enforced by the real registry', async () => {
    const dm = createMockAdapters({ role: 'dm', scenario: 'skirmishRound2' })
    const player = createMockAdapters({ role: 'player', scenario: 'skirmishRound2' })
    const lobby = createMockAdapters({ role: 'dm', scenario: 'skirmishLobby' })
    const base = {
      commandId: '00000000-0000-4000-8000-0000000c0001',
      encounterId: '00000000-0000-4000-8000-0000000e0001',
    }
    expect(
      await player.adapters.commands.submit({ ...base, command: { kind: 'encounter.pause' } }),
    ).toMatchObject({ ok: false, error: { code: 'forbidden' } })
    expect(
      await lobby.adapters.commands.submit({ ...base, command: { kind: 'encounter.pause' } }),
    ).toMatchObject({ ok: false, error: { code: 'invalid_lifecycle' } })
    const first = await dm.adapters.commands.submit({
      ...base,
      command: { kind: 'encounter.pause' },
    })
    const again = await dm.adapters.commands.submit({
      ...base,
      command: { kind: 'encounter.pause' },
    })
    expect(first).toMatchObject({ ok: true, result: { status: 'applied' } })
    expect(again).toMatchObject({ ok: true, result: { status: 'duplicate' } })
    expect(dm.control.submitted).toHaveLength(1)
    expect(
      await dm.adapters.commands.submit({ ...base, command: { kind: 'bogus' } } as never),
    ).toMatchObject({ ok: false, error: { code: 'invalid_command' } })
  })

  it('library deletes are soft; exports contain no credentials', async () => {
    const { adapters: a } = createMockAdapters({ role: 'dm' })
    const list = await a.library.listCreatures()
    expect(list.ok && list.value.length).toBeGreaterThan(0)
    if (list.ok) await a.library.deleteCreature(list.value[0]!.id)
    const after = await a.library.listCreatures()
    expect(after.ok && after.value.length).toBe(list.ok ? list.value.length - 1 : -1)
    const exported = await a.library.exportAll()
    expect(JSON.stringify(exported)).not.toMatch(/password|secret|token|apikey|service_role/i)
  })

  it('registry throws a clear error when adapters are missing', async () => {
    resetAdapters()
    const { useAdapters } = await import('../adapters/registry')
    expect(() => useAdapters()).toThrow(/not registered/)
  })
})
