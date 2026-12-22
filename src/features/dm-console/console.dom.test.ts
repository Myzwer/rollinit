import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { defineComponent, h } from 'vue'
import { createMemoryHistory, RouterView } from 'vue-router'
import { reduce } from '@/domain/reducer'
import { C, FIXTURE_STATES, fid, NS, T0 } from '@/fixtures'
import { createMockAdapters, type FixtureScenario, type MockControl } from '@/lib/adapters/mock'
import { ok } from '@/lib/adapters/types'
import { setAdapters } from '@/lib/adapters/registry'
import { createAppRouter } from '@/router'
import { DmSnapshot } from '@/schemas/contracts'
import type { LiveStateV1 } from '@/schemas/live-state'

const SKIRMISH = fid(NS.encounter, 1)
const SOLO = fid(NS.encounter, 2)
let wrapper: VueWrapper | null = null

afterEach(() => {
  wrapper?.unmount()
  wrapper = null
  document.body.innerHTML = ''
})

async function mountAt(
  path: string,
  scenario: FixtureScenario,
  derive?: () => LiveStateV1,
): Promise<{ control: MockControl }> {
  setActivePinia(createPinia())
  const mock = createMockAdapters({ role: 'dm', scenario })
  if (derive) {
    const fetchBase = mock.adapters.snapshots.fetch
    mock.adapters.snapshots.fetch = async (id) => {
      const res = await fetchBase(id)
      if (!res.ok || res.value.role !== 'dm') return res
      return ok(DmSnapshot.parse({ ...res.value, state: derive() }))
    }
  }
  setAdapters(mock.adapters)
  const router = createAppRouter(createMemoryHistory())
  await router.push(path)
  await router.isReady()
  const Root = defineComponent({ render: () => h(RouterView) })
  wrapper = mount(Root, { global: { plugins: [router] }, attachTo: document.body })
  for (let i = 0; i < 5; i++) await flushPromises()
  return { control: mock.control }
}

const kinds = (control: MockControl) => control.submitted.map((e) => e.command.kind)
const byTestId = (id: string) => document.querySelector<HTMLElement>(`[data-testid="${id}"]`)
const press = (key: string, target: EventTarget = window) =>
  target.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true }))

describe('DM console layout', () => {
  it('renders exactly two regions: initiative sidebar and workspace', async () => {
    await mountAt(`/live/${SKIRMISH}`, 'skirmishRound2')
    const regions = [...document.querySelectorAll('[data-region]')].map((el) =>
      el.getAttribute('data-region'),
    )
    expect(regions).toEqual(['initiative', 'workspace'])
    expect(
      document.querySelector('[data-region="initiative"] [aria-current="step"]'),
    ).not.toBeNull()
  })

  it('redirects a lobby-state encounter to the lobby route', async () => {
    await mountAt(`/live/${SKIRMISH}`, 'skirmishLobby')
    await vi.waitFor(() => expect(byTestId('dm-lobby')).not.toBeNull())
  })
})

describe('Next Turn', () => {
  it('sends turn.advance guarded by the current turn occurrence (button and N key)', async () => {
    const { control } = await mountAt(`/live/${SKIRMISH}`, 'skirmishRound2')
    byTestId('next-turn')!.click()
    await flushPromises()
    const sent = control.submitted.at(-1)!.command
    expect(sent).toEqual({
      kind: 'turn.advance',
      expectedTurnOccurrenceId: FIXTURE_STATES.skirmishRound2.turn!.occurrenceId,
    })
    press('n')
    await flushPromises()
    expect(kinds(control).filter((k) => k === 'turn.advance')).toHaveLength(2)
    expect(new Set(control.submitted.map((e) => e.commandId)).size).toBe(control.submitted.length)
  })

  it('ignores the shortcut while typing in a field', async () => {
    const { control } = await mountAt(`/live/${SKIRMISH}`, 'skirmishRound2')
    const input = document.createElement('input')
    document.body.appendChild(input)
    input.focus()
    press('n', input)
    await flushPromises()
    expect(control.submitted).toHaveLength(0)
  })

  it('blocks writes while offline and says why', async () => {
    const { control } = await mountAt(`/live/${SKIRMISH}`, 'skirmishRound2')
    control.setConnection('offline')
    await flushPromises()
    expect(byTestId('next-turn')!.hasAttribute('disabled')).toBe(true)
    press('n')
    await flushPromises()
    expect(control.submitted).toHaveLength(0)
    expect(byTestId('feedback')?.textContent).toMatch(/connection/i)
  })

  it('leaves the end-of-turn reminder decision to the engine', async () => {
    const { control } = await mountAt(`/live/${SOLO}`, 'soloCreatureTurn')
    press('n')
    await flushPromises()
    expect(kinds(control)).toEqual(['turn.advance'])
    expect(byTestId('end-anyway')).toBeNull()
  })

  it("shows the engine's open reminder and continues with a guarded turn.advance", async () => {
    const base = FIXTURE_STATES.soloCreatureTurn
    let seq = 0
    const out = reduce(
      base,
      { kind: 'turn.advance', expectedTurnOccurrenceId: base.turn!.occurrenceId },
      {
        actor: { role: 'dm', userId: fid(NS.user, 1) },
        now: new Date(T0 + 3_600_000).toISOString(),
        nextVersion: 25,
        newId: () => fid(0xe0, ++seq),
        newPublicId: () => `e_reminder${++seq}`,
        commandId: fid(NS.command, 990),
        libraryDefinitions: {},
      },
    )
    if (!out.ok) throw new Error(out.error.message)
    expect(out.state.turn?.occurrenceId).toBe(base.turn!.occurrenceId)
    const { control } = await mountAt(`/live/${SOLO}`, 'soloCreatureTurn', () => out.state)
    expect(byTestId('end-anyway')).not.toBeNull()
    byTestId('end-anyway')!.click()
    await flushPromises()
    expect(control.submitted.map((e) => e.command)).toEqual([
      { kind: 'turn.advance', expectedTurnOccurrenceId: base.turn!.occurrenceId },
    ])
  })

  it('replaces Next Turn with the between-turn opportunity', async () => {
    const { control } = await mountAt(`/live/${SOLO}`, 'soloLegendaryInterlude')
    expect(byTestId('interlude')).not.toBeNull()
    expect(byTestId('next-turn')).toBeNull()
    press('n')
    await flushPromises()
    expect(control.submitted).toHaveLength(0)
  })
})

describe('inspection', () => {
  it('selecting a combatant changes inspection only, never the turn', async () => {
    const { control } = await mountAt(`/live/${SKIRMISH}`, 'skirmishRound2')
    const mageRow = [
      ...document.querySelectorAll<HTMLButtonElement>('[data-region="initiative"] button'),
    ].find((b) => b.textContent?.includes('Placeholder Mage'))!
    mageRow.click()
    await flushPromises()
    expect(byTestId('inspected-name')!.textContent).toContain('Placeholder Mage')
    expect(mageRow.getAttribute('aria-pressed')).toBe('true')
    expect(control.submitted).toHaveLength(0)
  })

  it('switches between Offense, Defense and Full with 1/2/3', async () => {
    await mountAt(`/live/${SKIRMISH}`, 'skirmishRound2')
    press('3')
    await flushPromises()
    const checked = () =>
      document.querySelector('[role="radiogroup"] [aria-checked="true"]')?.textContent ?? ''
    expect(checked()).toContain('Full')
    press('1')
    await flushPromises()
    expect(checked()).toContain('Offense')
  })
})

describe('prompts and defeat', () => {
  it('shows the concentration check as one modal and resolves it with a command', async () => {
    const { control } = await mountAt(`/live/${SKIRMISH}`, 'skirmishConcentrationCheck')
    expect(byTestId('concentration-prompt')).not.toBeNull()
    byTestId('concentration-maintained')!.click()
    await flushPromises()
    const sent = control.submitted.at(-1)!.command
    expect(sent.kind).toBe('prompt.resolve')
    expect(sent.kind === 'prompt.resolve' && sent.resolution.outcome).toBe('maintained')
  })

  it('never auto-defeats: the DM confirms through a dialog', async () => {
    const { control } = await mountAt(`/live/${SKIRMISH}`, 'skirmishDefeatFlagged')
    expect(control.submitted).toHaveLength(0)
    const open = [...document.querySelectorAll<HTMLButtonElement>('button')].find((b) =>
      b.textContent?.includes('Confirm defeat…'),
    )!
    open.click()
    await flushPromises()
    byTestId('confirm-defeat')!.click()
    await flushPromises()
    expect(control.submitted.at(-1)!.command).toEqual({
      kind: 'creature.confirm_defeat',
      creatureId: C.raider1,
    })
  })
})

describe('DM lobby', () => {
  it('keeps Begin Combat disabled and names who is missing initiative', async () => {
    await mountAt(`/live/${SKIRMISH}/lobby`, 'skirmishLobby')
    expect(byTestId('begin-combat')!.hasAttribute('disabled')).toBe(true)
    expect(byTestId('begin-reason')!.textContent).toContain('Character Two')
  })

  it('saves an entered initiative through initiative.set', async () => {
    const { control } = await mountAt(`/live/${SKIRMISH}/lobby`, 'skirmishLobby')
    const empty = [
      ...document.querySelectorAll<HTMLInputElement>('[data-testid="lobby-initiative"]'),
    ].find((i) => i.value === '')!
    empty.value = '15'
    empty.dispatchEvent(new Event('input'))
    empty.dispatchEvent(new Event('change'))
    await flushPromises()
    const sent = control.submitted.at(-1)!.command
    expect(sent.kind).toBe('initiative.set')
    expect(sent.kind === 'initiative.set' && sent.initiative).toBe(15)
  })
})
