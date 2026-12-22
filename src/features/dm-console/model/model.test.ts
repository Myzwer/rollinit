import { describe, expect, it } from 'vitest'
import { C, FIXTURE_STATES, P, S } from '@/fixtures'
import { createMockAdapters } from '@/lib/adapters/mock'
import { DmSnapshot } from '@/schemas/contracts'
import type { LiveStateV1 } from '@/schemas/live-state'
import { PREVIEW_SCENARIOS } from '../dev/scenarios'
import {
  abilityAvailability,
  actionEconomy,
  forgottenBonusActions,
  offenseGroups,
  resourceViews,
} from './abilities'
import { buildHistory, buildPending } from './damage'
import { healthOf } from './health'
import { buildInitiative, creatureOrder, lobbyReadiness } from './initiative'
import { initialInspection, onSnapshot, select, setMode, step } from './inspection'
import { buildInterlude, formatElapsed, turnElapsedMs } from './interlude'
import { attentionItems, damageAttentionCount, urgentPrompt } from './prompts'

type Mutable<T> = { -readonly [K in keyof T]: T[K] }
const clone = (s: LiveStateV1) => structuredClone(s) as Mutable<LiveStateV1>
const derived = (name: string) => PREVIEW_SCENARIOS[name]!.derive!()

async function dmSnapshot(state: LiveStateV1): Promise<DmSnapshot> {
  const { adapters } = createMockAdapters({ role: 'dm', scenario: 'skirmishRound2' })
  const res = await adapters.snapshots.fetch(state.encounterId)
  if (!res.ok || res.value.role !== 'dm') throw new Error('fixture snapshot unavailable')
  return DmSnapshot.parse({ ...res.value, state })
}

describe('preview scenarios', () => {
  it('derive states that satisfy the strict DmSnapshot contract', async () => {
    for (const name of ['concentrationCheck', 'defeatFlagged', 'soloCreatureTurn']) {
      await expect(dmSnapshot(derived(name)), name).resolves.toBeTruthy()
    }
  })
})

describe('initiative view', () => {
  it('marks current and next from the authoritative turn and groups shared slots', async () => {
    const view = buildInitiative(await dmSnapshot(FIXTURE_STATES.skirmishRound2))
    expect(view.currentSlotId).toBe(FIXTURE_STATES.skirmishRound2.turn!.slotId)
    expect(view.entries.filter((e) => e.isCurrent)).toHaveLength(1)
    expect(view.entries.filter((e) => e.isNext)).toHaveLength(1)
    const raiders = view.entries.find((e) => e.slot.id === S.raiders)!
    expect(raiders.isGroup).toBe(true)
    expect(raiders.members.map((m) => m.creature.id)).toEqual([C.raider1, C.raider2, C.raider3])
  })

  it('skips fully defeated slots when computing next', async () => {
    const view = buildInitiative(await dmSnapshot(FIXTURE_STATES.skirmishCompleted))
    const raiders = view.entries.find((e) => e.slot.id === S.raiders)!
    expect(raiders.canAct).toBe(false)
    expect(raiders.isNext).toBe(false)
  })

  it('lists creatures in sidebar order for keyboard stepping', async () => {
    const order = creatureOrder(buildInitiative(await dmSnapshot(FIXTURE_STATES.skirmishRound2)))
    expect(order.indexOf(C.mage)).toBeLessThan(order.indexOf(C.raider1))
  })
})

describe('lobby readiness', () => {
  it('blocks Begin Combat until every slot has initiative', async () => {
    const r = lobbyReadiness(buildInitiative(await dmSnapshot(FIXTURE_STATES.skirmishLobby)))
    expect(r.ready).toBe(false)
    expect(r.missing.map((e) => e.participant?.id)).toContain(P.pc2)
    expect(r.submittedPlayers).toBeLessThan(r.totalPlayers)
  })

  it('reports ties and readiness once all values exist', async () => {
    const s = clone(FIXTURE_STATES.skirmishLobby)
    s.slots = s.slots.map((slot) => ({ ...slot, initiative: slot.initiative ?? 18 }))
    const r = lobbyReadiness(buildInitiative(await dmSnapshot(s)))
    expect(r.ready).toBe(true)
    expect(r.ties.some((g) => g.some((e) => e.participant?.id === P.pc2))).toBe(true)
  })
})

describe('health', () => {
  it('distinguishes bloodied, zero (needs confirmation) and confirmed defeat', () => {
    const flagged = derived('defeatFlagged').creatures.find((c) => c.id === C.raider1)!
    expect(healthOf(flagged).state).toBe('zero')
    const done = FIXTURE_STATES.skirmishCompleted.creatures.find((c) => c.id === C.raider1)!
    expect(healthOf(done).state).toBe('defeated')
    const mage = FIXTURE_STATES.skirmishRound2.creatures.find((c) => c.id === C.mage)!
    expect(healthOf(mage).state).toBe('bloodied')
  })
})

describe('abilities and action economy', () => {
  const solo = derived('soloCreatureTurn')
  const colossus = solo.creatures.find((c) => c.id === C.colossus)!
  const def = solo.definitions[colossus.definitionKey]!

  it('derives action/bonus usage on the creature own turn from marked uses', () => {
    const economy = actionEconomy(solo, def, colossus)
    expect(economy.ownTurn).toBe(true)
    expect(economy.action).toBe(true)
    expect(economy.bonusAction).toBe(false)
  })

  it('only reminds about meaningful unused bonus actions', () => {
    const reminders = forgottenBonusActions(solo, def, colossus)
    expect(reminders.length).toBeGreaterThan(0)
    expect(reminders.every((a) => a.actionType === 'bonus_action')).toBe(true)
  })

  it('reports recharge and limited resources from authoritative state', () => {
    const views = resourceViews(def, colossus)
    expect(views.find((r) => r.control === 'recharge')).toBeTruthy()
    expect(views.find((r) => r.control === 'counter')).toBeTruthy()
    for (const g of offenseGroups(def)) {
      for (const a of g.abilities) {
        const av = abilityAvailability(solo, def, colossus, a)
        expect(typeof av.usable).toBe('boolean')
      }
    }
  })
})

describe('inspection is independent of the turn', () => {
  const r2 = FIXTURE_STATES.skirmishRound2

  it('PC turn: falls back to an enemy in Defense view; creature turn: Offense on that creature', () => {
    const pcTurn = onSnapshot(initialInspection(), r2)
    expect(pcTurn.selection?.kind).toBe('creature')
    expect(pcTurn.mode).toBe('defense')

    const solo = derived('soloCreatureTurn')
    const creatureTurn = onSnapshot(initialInspection(), solo)
    expect(creatureTurn.selection).toEqual({ kind: 'creature', id: C.colossus })
    expect(creatureTurn.mode).toBe('offense')
  })

  it('keeps a manual selection and view until the next turn transition', () => {
    let st = onSnapshot(initialInspection(), r2)
    st = select(st, { kind: 'creature', id: C.mage })
    st = setMode(st, 'full')
    const again = onSnapshot(st, r2)
    expect(again.selection).toEqual({ kind: 'creature', id: C.mage })
    expect(again.mode).toBe('full')
  })

  it('steps through creatures and wraps', () => {
    const order = [C.mage, C.hound, C.raider1]
    let st = select(initialInspection(), { kind: 'creature', id: C.raider1 })
    st = step(st, order, 1)
    expect(st.selection).toEqual({ kind: 'creature', id: C.mage })
    st = step(st, order, -1)
    expect(st.selection).toEqual({ kind: 'creature', id: C.raider1 })
  })
})

describe('damage view', () => {
  it('lists pending decisions with their reason and options', () => {
    const pending = buildPending(FIXTURE_STATES.skirmishPendingDamage)
    expect(pending).toHaveLength(1)
    expect(pending[0]!.reasonText).toBeTruthy()
    expect(pending[0]!.prompt?.options.length).toBeGreaterThan(0)
  })

  it('shows history newest first with original vs effective values', () => {
    const rows = buildHistory(FIXTURE_STATES.skirmishPendingDamage)
    const seqs = rows.map((r) => r.entry.seq)
    expect(seqs).toEqual([...seqs].sort((a, b) => b - a))
    const resisted = buildHistory(derived('concentrationCheck'))[0]!
    expect(resisted.originalText).toContain('8')
    expect(resisted.modifiers.join(' ')).toMatch(/Resistance/)
  })
})

describe('prompts and attention', () => {
  it('raises a concentration check as the single urgent modal, and can be snoozed', () => {
    const s = derived('concentrationCheck')
    const urgent = urgentPrompt(s)
    expect(urgent?.kind).toBe('concentration_check')
    expect(urgentPrompt(s, [urgent!.id])).toBeNull()
    expect(
      attentionItems(s, urgent!.id).some((i) => i.kind === 'prompt' && i.prompt.id === urgent!.id),
    ).toBe(false)
  })

  it('keeps defeat confirmation and pending damage as non-modal attention', () => {
    expect(urgentPrompt(derived('defeatFlagged'))).toBeNull()
    expect(attentionItems(derived('defeatFlagged')).length).toBeGreaterThan(0)
    expect(damageAttentionCount(FIXTURE_STATES.skirmishPendingDamage)).toBe(1)
    expect(damageAttentionCount(FIXTURE_STATES.skirmishRound2)).toBe(0)
  })
})

describe('interlude', () => {
  it('lists legendary options and recommends the next villain action', () => {
    const legendary = buildInterlude(FIXTURE_STATES.soloLegendaryInterlude)
    expect(legendary?.kind).toBe('legendary')
    expect(legendary?.options.length).toBeGreaterThan(0)

    const villain = buildInterlude(FIXTURE_STATES.soloVillainInterlude)!
    const recommended = villain.options.filter((o) => o.recommended)
    expect(recommended).toHaveLength(1)
    expect(recommended[0]!.availability.usable).toBe(true)
    expect(buildInterlude(FIXTURE_STATES.skirmishRound2)).toBeNull()
  })

  it('excludes paused time from the elapsed turn timer', () => {
    const t = {
      ...FIXTURE_STATES.skirmishRound2.turn!,
      startedAt: '2026-01-01T00:00:00.000Z',
      pausedAt: null,
      accumulatedPauseMs: 30_000,
    }
    expect(turnElapsedMs(t, Date.parse('2026-01-01T00:01:30.000Z'))).toBe(60_000)
    expect(formatElapsed(65_000)).toBe('1:05')
  })
})
