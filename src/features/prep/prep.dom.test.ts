import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { h } from 'vue'
import { createMemoryHistory, RouterView, type Router, type RouterHistory } from 'vue-router'
import { FIXTURE_STATES, PREPARED_SKIRMISH, placeholderMage } from '@/fixtures'
import { createMockAdapters } from '@/lib/adapters/mock'
import { setAdapters } from '@/lib/adapters/registry'
import type { Adapters } from '@/lib/adapters/types'
import { createAppRouter } from '@/router'
import { makeError } from '@/schemas/errors'

type Library = Adapters['library']

let wrapper: VueWrapper | null = null

afterEach(() => {
  wrapper?.unmount()
  wrapper = null
})

async function settle() {
  for (let i = 0; i < 5; i++) await flushPromises()
}

async function mountAt(path: string, overrides: Partial<Library> = {}) {
  const pinia = createPinia()
  setActivePinia(pinia)
  const { adapters } = createMockAdapters({ role: 'dm' })
  const library: Library = { ...adapters.library, ...overrides }
  setAdapters({ ...adapters, library })
  const history: RouterHistory = createMemoryHistory()
  const router = createAppRouter(history)
  await router.push(path)
  await router.isReady()
  wrapper = mount({ render: () => h(RouterView) }, { global: { plugins: [pinia, router] } })
  await settle()
  return { router, history, library, wrapper }
}

/** Route components are lazy-loaded, so the first visit can outlast a few promise flushes. */
async function waitForRoute(router: Router, name: string) {
  await vi.waitFor(() => expect(router.currentRoute.value.name).toBe(name), { timeout: 5000 })
  await settle()
}

function button(w: VueWrapper, text: string) {
  const found = w.findAll('button').find((b) => b.text().includes(text))
  if (!found) throw new Error(`No button containing “${text}”`)
  return found
}

async function importJson(w: VueWrapper, json: string) {
  await w.findAll('textarea')[0]!.setValue(json)
  await w.find('form').trigger('submit')
  await settle()
}

describe('JSON import', () => {
  it('saves a valid creature immediately and opens it for optional inspection', async () => {
    const { router, library, wrapper: w } = await mountAt('/library/import')
    const before = await library.listCreatures()
    await importJson(
      w,
      '```json\n' + JSON.stringify({ ...placeholderMage, name: 'Lorem Conjurer' }) + '\n```',
    )

    await waitForRoute(router, 'library-creature')
    const route = router.currentRoute.value
    expect(route.query.imported).toBe('1')
    const after = await library.listCreatures()
    expect(after.ok && before.ok && after.value.length - before.value.length).toBe(1)
    expect(w.text()).toContain('Lorem Conjurer')
  })

  it('rejects invalid JSON with readable issues and saves nothing', async () => {
    const saveCreature = vi.fn<Library['saveCreature']>()
    const { router, wrapper: w } = await mountAt('/library/import', { saveCreature })
    await importJson(w, JSON.stringify({ ...placeholderMage, schemaVersion: 2 }))

    expect(saveCreature).not.toHaveBeenCalled()
    expect(router.currentRoute.value.name).toBe('library-import')
    expect(w.text()).toContain('Nothing was saved')
    await importJson(w, '{ not json')
    expect(saveCreature).not.toHaveBeenCalled()
  })

  it('shows the AI importer as unavailable without blocking JSON import', async () => {
    const { wrapper: w } = await mountAt('/library/import?mode=ai')
    expect(w.text()).toContain('The AI importer is off')
    expect(button(w, 'Convert and save').attributes('disabled')).toBeDefined()
  })
})

describe('encounter builder', () => {
  it('keeps the draft through an import and adds the new creature on return', async () => {
    const { router, wrapper: w } = await mountAt('/encounters/new')
    const name = w.findAll('input').find((i) => i.attributes('required') !== undefined)!
    await name.setValue('Lorem Ambush')

    await router.push({ name: 'library-import', query: { returnTo: '/encounters/new' } })
    await settle()
    await importJson(w, JSON.stringify({ ...placeholderMage, name: 'Ipsum Hexer' }))
    await waitForRoute(router, 'encounter-new')
    await vi.waitFor(() => expect(router.currentRoute.value.query.added).toBeUndefined())

    expect(router.currentRoute.value.path).toBe('/encounters/new')
    expect(router.currentRoute.value.query.added).toBeUndefined()
    const nameInput = w.findAll('input').find((i) => i.attributes('required') !== undefined)!
    expect((nameInput.element as HTMLInputElement).value).toBe('Lorem Ambush')
    expect(w.get('[aria-labelledby="combatants-title"]').text()).toContain('Ipsum Hexer')
  })

  it('refuses to save without a name, then saves and switches to the edit route', async () => {
    const { router, library, wrapper: w } = await mountAt('/encounters/new')
    await w.get('button[aria-label="Add Placeholder Mage as enemy"]').trigger('click')
    await button(w, 'Save encounter').trigger('click')
    await settle()
    expect(w.text()).toContain('Not saved yet')
    expect(router.currentRoute.value.name).toBe('encounter-new')

    const name = w.findAll('input').find((i) => i.attributes('required') !== undefined)!
    await name.setValue('Dolor Skirmish')
    await button(w, 'Save encounter').trigger('click')
    await waitForRoute(router, 'encounter-edit')

    expect(router.currentRoute.value.name).toBe('encounter-edit')
    const list = await library.listPrepared()
    const saved = list.ok ? list.value.find((p) => p.name === 'Dolor Skirmish') : undefined
    expect(saved?.creatures[0]?.snapshot.name).toBe('Placeholder Mage')
    expect(router.currentRoute.value.params.id).toBe(saved?.id)
  })
})

describe('start encounter handoff', () => {
  it('opens the DM lobby and passes the join code in history state, not the URL', async () => {
    const startEncounter = vi.fn<Library['startEncounter']>(async () => ({
      ok: true as const,
      value: { encounterId: FIXTURE_STATES.skirmishLobby.encounterId, joinCode: 'MOCKJOIN1234' },
    }))
    const { router, history, wrapper: w } = await mountAt('/encounters', { startEncounter })
    await button(w, 'Start encounter').trigger('click')
    await waitForRoute(router, 'live-lobby')

    expect(startEncounter).toHaveBeenCalledWith(PREPARED_SKIRMISH.id)
    const route = router.currentRoute.value
    expect(route.params.id).toBe(FIXTURE_STATES.skirmishLobby.encounterId)
    expect(route.fullPath).not.toContain('MOCKJOIN1234')
    expect(history.state.joinCode).toBe('MOCKJOIN1234')
  })

  it('stays put and explains when the server refuses to start', async () => {
    const startEncounter = vi.fn<Library['startEncounter']>(async () => ({
      ok: false as const,
      error: makeError('unavailable', 'Lorem service unavailable.'),
    }))
    const { router, wrapper: w } = await mountAt('/encounters', { startEncounter })
    await button(w, 'Start encounter').trigger('click')
    await settle()
    expect(router.currentRoute.value.name).toBe('encounters')
    expect(w.text()).toContain('Lorem service unavailable.')
  })
})

describe('backup restore', () => {
  function chooseFile(w: VueWrapper, text: string) {
    const input = w.get('input[type="file"]')
    const file = new File([text], 'lorem-backup.json', { type: 'application/json' })
    Object.defineProperty(input.element, 'files', { value: [file], configurable: true })
    return input.trigger('change')
  }

  it('validates the file, previews the plan, then applies the chosen policy', async () => {
    const plan = { create: 3, skip: 2, replace: 0, conflicts: [] }
    const planImport = vi.fn<Library['planImport']>(async () => ({
      ok: true as const,
      value: plan,
    }))
    const applyImport = vi.fn<Library['applyImport']>(async () => ({
      ok: true as const,
      value: plan,
    }))
    const { library, wrapper: w } = await mountAt('/settings', { planImport, applyImport })
    const exported = await library.exportAll()
    if (!exported.ok) throw new Error('export failed')

    await chooseFile(w, JSON.stringify(exported.value))
    await settle()
    await button(w, 'Check what will change').trigger('click')
    await settle()
    expect(planImport).toHaveBeenCalledWith(exported.value, 'skip')
    expect(w.get('[data-testid="restore-plan"]').text()).toContain('3 to add')
    expect(applyImport).not.toHaveBeenCalled()

    await button(w, 'Restore').trigger('click')
    await settle()
    expect(applyImport).toHaveBeenCalledWith(exported.value, 'skip')
    expect(w.text()).toContain('Restore complete')
  })

  it('rejects a file that is not a Rollinit backup before contacting the server', async () => {
    const planImport = vi.fn<Library['planImport']>()
    const { wrapper: w } = await mountAt('/settings', { planImport })
    await chooseFile(w, JSON.stringify({ format: 'lorem', schemaVersion: 1 }))
    await settle()
    expect(w.text()).toContain('cannot be restored')
    expect(w.findAll('button').some((b) => b.text().includes('Check what will change'))).toBe(false)
    expect(planImport).not.toHaveBeenCalled()
  })
})
