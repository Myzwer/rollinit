import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { afterEach, describe, expect, it } from 'vitest'
import { h, nextTick } from 'vue'
import { RouterView, createMemoryHistory } from 'vue-router'
import { FIXTURE_STATES } from '@/fixtures'
import { createMockAdapters, type FixtureScenario, type MockControl } from '@/lib/adapters/mock'
import { setAdapters } from '@/lib/adapters/registry'
import type { Adapters } from '@/lib/adapters/types'
import { createAppRouter } from '@/router'
import type { CommandEnvelope, CommandResponse } from '@/schemas/commands'
import type { ConnectionStatus } from '@/schemas/contracts'
import { makeError } from '@/schemas/errors'

const ENC = FIXTURE_STATES.skirmishRound2.encounterId

interface Setup {
  scenario: FixtureScenario
  seat?: number
  path?: string
  connection?: ConnectionStatus
  wrap?: (a: Adapters) => Adapters
}

let wrapper: VueWrapper | null = null

async function settle() {
  for (let i = 0; i < 6; i++) {
    await flushPromises()
    await nextTick()
  }
}

async function render({ scenario, seat = 0, path, connection = 'live', wrap }: Setup) {
  const pinia = createPinia()
  setActivePinia(pinia)
  const mock = createMockAdapters({ role: 'player', scenario, seatIndex: seat })
  mock.control.setConnection(connection)
  setAdapters(wrap ? wrap(mock.adapters) : mock.adapters)
  const router = createAppRouter(createMemoryHistory())
  await router.push(path ?? `/play/${ENC}`)
  await router.isReady()
  wrapper = mount(
    { render: () => h(RouterView) },
    {
      global: { plugins: [pinia, router] },
      attachTo: document.body,
    },
  )
  await settle()
  return { w: wrapper, control: mock.control, router }
}

afterEach(() => {
  wrapper?.unmount()
  wrapper = null
  document.body.innerHTML = ''
  localStorage.clear()
})

const button = (w: VueWrapper, text: string) =>
  w.findAll('button').find((b) => b.text().trim().startsWith(text))

const commands = (control: MockControl, kind: string): CommandEnvelope[] =>
  control.submitted.filter((c) => c.command.kind === kind)

const cartForm = (w: VueWrapper) => w.find('section[aria-labelledby="damage-heading"] form')

async function enterHit(w: VueWrapper, parts: [string, string][]) {
  for (let i = 0; i < parts.length; i++) {
    if (i > 0) await button(w, 'Add damage type to this hit')!.trigger('click')
    const [amount, type] = parts[i]!
    await cartForm(w).findAll('input[inputmode="numeric"]')[i]!.setValue(amount)
    const group = cartForm(w).findAll('[role="radiogroup"]')[i]!
    const chip = group.findAll('button').find((b) => b.text().trim() === type)
    if (chip) await chip.trigger('click')
    else await group.find('select').setValue(type)
  }
}

describe('player live: secrecy', () => {
  it('round 1 never renders hidden creatures, DM labels or private notes', async () => {
    const { w } = await render({ scenario: 'skirmishRound1', seat: 1 })
    const html = document.body.innerHTML
    for (const c of FIXTURE_STATES.skirmishRound1.creatures.filter(
      (x) => x.visibility === 'hidden',
    )) {
      expect(html).not.toContain(c.publicId)
      expect(html).not.toContain(c.publicLabel)
    }
    expect(html).not.toContain('Placeholder')
    expect(html).not.toContain('Warding Veil')
    expect(html).not.toContain('Lorem ipsum note.')
    expect(w.text()).toContain('Shared guesses, names and journals unlock in round 2.')
    expect(w.text()).not.toContain("You're on deck")
  })

  it('a later reveal shows the creature once the projection includes it', async () => {
    const { w } = await render({ scenario: 'skirmishPendingDamage', seat: 0 })
    expect(w.text()).toContain('Shape 1')
    expect(w.text()).toContain("You're on deck")
  })
})

describe('player live: end turn', () => {
  it('sends exactly one guarded command, even on a double click', async () => {
    const { w, control } = await render({ scenario: 'skirmishRound2', seat: 0 })
    const end = button(w, 'End turn')!
    await end.trigger('click')
    await end.trigger('click')
    await settle()
    await button(w, 'End turn')!.trigger('click')
    await settle()
    const sent = commands(control, 'turn.end_mine')
    expect(sent).toHaveLength(1)
    expect(sent[0]!.command).toEqual({
      kind: 'turn.end_mine',
      expectedTurnOccurrenceId: FIXTURE_STATES.skirmishRound2.turn!.occurrenceId,
    })
  })

  it('is not offered to a player who is not acting', async () => {
    const { w } = await render({ scenario: 'skirmishRound2', seat: 1 })
    expect(button(w, 'End turn')).toBeUndefined()
    expect(w.text()).toContain('Acting: Character One')
  })
})

describe('player live: damage cart', () => {
  it('one hit with two damage types is one command with two components', async () => {
    const { w, control } = await render({ scenario: 'skirmishRound2' })
    await enterHit(w, [
      ['15', 'piercing'],
      ['12', 'radiant'],
    ])
    expect(w.text()).toContain('27')
    await cartForm(w).trigger('submit')
    await settle()
    const sent = commands(control, 'damage.submit')
    expect(sent).toHaveLength(1)
    expect(sent[0]!.command).toMatchObject({
      components: [
        { type: 'piercing', amount: 15 },
        { type: 'radiant', amount: 12 },
      ],
    })
    expect(w.text()).toContain('15 piercing + 12 radiant')
  })

  it('"log hit & add another" keeps independent hits as separate commands', async () => {
    const { w, control } = await render({ scenario: 'skirmishRound2' })
    await enterHit(w, [['7', 'slashing']])
    await button(w, 'Log hit & add another')!.trigger('click')
    await enterHit(w, [['9', 'slashing']])
    await button(w, 'Log hit & add another')!.trigger('click')
    await settle()
    const sent = commands(control, 'damage.submit')
    expect(sent.map((c) => c.command)).toMatchObject([
      { components: [{ type: 'slashing', amount: 7 }] },
      { components: [{ type: 'slashing', amount: 9 }] },
    ])
    expect(new Set(sent.map((c) => c.commandId)).size).toBe(2)
  })

  it('validates before sending', async () => {
    const { w, control } = await render({ scenario: 'skirmishRound2' })
    await cartForm(w).find('input[inputmode="numeric"]').setValue('0')
    await cartForm(w).trigger('submit')
    await settle()
    expect(w.text()).toContain('Damage must be at least 1.')
    expect(commands(control, 'damage.submit')).toEqual([])
  })

  it('offline disables damage and end turn; nothing is queued', async () => {
    const { w, control } = await render({ scenario: 'skirmishRound2', connection: 'offline' })
    expect(w.text()).toContain('You are offline. Damage is paused until you reconnect.')
    expect(button(w, 'Log hit')!.attributes('disabled')).toBeDefined()
    expect(button(w, 'End turn')!.attributes('disabled')).toBeDefined()
    await cartForm(w).trigger('submit')
    await settle()
    expect(control.submitted).toEqual([])
  })

  it('paused combat blocks damage with a neutral reason', async () => {
    const { w } = await render({ scenario: 'skirmishPaused' })
    expect(w.text()).toContain('Paused by the DM')
    expect(button(w, 'Log hit')!.attributes('disabled')).toBeDefined()
  })

  it('a hidden target reads neutrally, and a retry reuses the same command id', async () => {
    const attempts: string[] = []
    let reply: CommandResponse = {
      ok: false,
      error: makeError('target_not_found', 'Target not found.'),
    }
    const { w } = await render({
      scenario: 'skirmishRound2',
      wrap: (a) => ({
        ...a,
        commands: {
          submit: async (env) => {
            if (env.command.kind !== 'damage.submit') return a.commands.submit(env)
            attempts.push(env.commandId)
            return reply
          },
        },
      }),
    })
    await enterHit(w, [['4', 'fire']])
    await cartForm(w).trigger('submit')
    await settle()
    expect(w.text()).toContain('That target is not available.')
    expect(button(w, 'Retry')).toBeUndefined()

    reply = { ok: false, error: makeError('unavailable', 'Unavailable.') }
    await enterHit(w, [['5', 'fire']])
    await cartForm(w).trigger('submit')
    await settle()
    await button(w, 'Retry')!.trigger('click')
    await settle()
    expect(attempts).toHaveLength(3)
    expect(attempts[2]).toBe(attempts[1])
  })
})

describe('player live: collaboration and suggestions', () => {
  it('round 2 shows shared names with attribution and the guess disclaimer', async () => {
    const { w } = await render({ scenario: 'skirmishRound2' })
    expect(w.text()).toContain('Ipsum')
    expect(w.text()).toContain('Not confirmed by the DM')
  })

  it('shows turn-start suggestions only to the recipient on their turn', async () => {
    const now = (a: Adapters): Adapters => ({
      ...a,
      snapshots: {
        fetch: async (id) => {
          const res = await a.snapshots.fetch(id)
          if (!res.ok || res.value.role !== 'player') return res
          const s = structuredClone(res.value)
          s.collab.suggestions[0]!.targetRound = s.public.round
          return { ok: true, value: s }
        },
      },
    })
    const mine = await render({ scenario: 'skirmishRound2', seat: 0, wrap: now })
    expect(mine.w.text()).toContain('Ideas from your party')
    await mine.w.find('button[aria-label="Dismiss suggestion from Character Two"]').trigger('click')
    await settle()
    expect(commands(mine.control, 'suggestion.dismiss')).toHaveLength(1)
    expect(mine.w.text()).not.toContain('Ideas from your party')
    mine.w.unmount()
    wrapper = null

    const other = await render({ scenario: 'skirmishRound2', seat: 1, wrap: now })
    expect(other.w.text()).not.toContain('Ideas from your party')
  })
})

describe('player lobby, join and recap', () => {
  it('validates and submits the player’s own initiative', async () => {
    const { w, control } = await render({
      scenario: 'skirmishLobby',
      seat: 1,
      path: `/play/${ENC}/lobby`,
    })
    const input = w.find('input')
    await input.setValue('abc')
    await w.find('form').trigger('submit')
    await settle()
    expect(w.text()).toContain('whole number')
    expect(commands(control, 'initiative.submit')).toEqual([])
    await input.setValue('15')
    await w.find('form').trigger('submit')
    await settle()
    expect(commands(control, 'initiative.submit').map((c) => c.command)).toEqual([
      { kind: 'initiative.submit', initiative: 15 },
    ])
    expect(w.text()).not.toContain('Raider')
  })

  it('joins by code and claims a seat', async () => {
    const { w, router } = await render({ scenario: 'skirmishLobby', path: '/join/DEMOCODE1234' })
    expect(w.text()).toContain('Character One')
    await button(w, 'Character Two')!.trigger('click')
    await settle()
    expect(router.currentRoute.value.name).toBe('play-lobby')
  })

  it('gives one generic message for a bad code', async () => {
    const { w } = await render({ scenario: 'skirmishLobby', path: '/join/INVALID00' })
    expect(w.text()).toContain('That code did not work. Check it with the DM.')
  })

  it('the recap names tied players and the Make Your Mark award', async () => {
    const { w } = await render({ scenario: 'skirmishCompleted', path: `/play/${ENC}/recap` })
    expect(w.text()).toContain('YOU WON')
    expect(w.text()).toContain('Most damage (tie)')
    expect(w.text()).toContain('Character Two & Character Three · 27')
    expect(w.text()).toContain('Make Your Mark')
  })

  it('moves a player from the live route to the recap when the fight is over', async () => {
    const { router } = await render({ scenario: 'skirmishCompleted' })
    expect(router.currentRoute.value.name).toBe('play-recap')
  })
})
