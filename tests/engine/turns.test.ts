import { describe, expect, it } from 'vitest'
import { buildPublicProjection, buildSeatProjections } from '../../src/domain/projection'
import { PREPARED_SKIRMISH } from '../../src/fixtures/library'
import { NS, fid } from '../../src/fixtures/ids'
import { C, P, S, soloLegendaryInterlude, soloVillainInterlude } from '../../src/fixtures/states'
import { Sim, lobbySim } from './support'

function skirmish() {
  const { sim, pid } = lobbySim(PREPARED_SKIRMISH)
  const [p1, p2, p3] = [1, 2, 3].map((n) => pid(fid(NS.participant, n))) as [string, string, string]
  return { sim, p1, p2, p3 }
}

function begun() {
  const s = skirmish()
  s.sim.player(s.p1, { kind: 'initiative.submit', initiative: 18 })
  s.sim.player(s.p2, { kind: 'initiative.submit', initiative: 10 })
  s.sim.player(s.p3, { kind: 'initiative.submit', initiative: 6 })
  s.sim.dm({ kind: 'combat.begin' })
  return s
}

const advance = (sim: Sim) => sim.dm({ kind: 'turn.advance', expectedTurnOccurrenceId: sim.turnId })

describe('lobby and Begin Combat', () => {
  it('builds a valid lobby: participants first, shared group in one slot, hidden creature kept', () => {
    const { sim } = skirmish()
    const s = sim.state
    expect(s.status).toBe('lobby')
    expect(s.slots.slice(0, 3).every((x) => x.kind === 'participant')).toBe(true)
    expect(s.slots.map((x) => x.tiebreak)).toEqual([0, 1, 2, 3, 4, 5, 6])
    const raiders = s.creatures.filter((c) => c.dmLabel.startsWith('Placeholder Raider'))
    expect(new Set(raiders.map((c) => c.slotId)).size).toBe(1)
    expect(new Set(raiders.map((c) => c.id)).size).toBe(3)
    expect(sim.creatureByLabel('Placeholder Shade').visibility).toBe('hidden')
    const pub = buildPublicProjection(s, 1)
    expect(pub.orderMode).toBe('hidden')
    expect(pub.order).toEqual([])
    expect(pub.creatures).toEqual([])
  })

  it('blocks Begin Combat until every entry has initiative, and only the DM can begin', () => {
    const { sim, p1 } = skirmish()
    sim.player(p1, { kind: 'initiative.submit', initiative: 18 })
    expect(sim.dmErr({ kind: 'combat.begin' }).code).toBe('unresolved_items')
    expect(sim.playerErr(p1, { kind: 'combat.begin' }).code).toBe('forbidden')
  })

  it('accepts a DM-entered initiative for a player and sorts the order on begin', () => {
    const { sim, p1, p2, p3 } = skirmish()
    sim.player(p1, { kind: 'initiative.submit', initiative: 18 })
    sim.player(p2, { kind: 'initiative.submit', initiative: 10 })
    sim.dm({ kind: 'initiative.set', slotId: sim.participantSlot(p3).id, initiative: 6 })
    const out = sim.dm({ kind: 'combat.begin' })
    expect(sim.state.status).toBe('active')
    expect(sim.state.round).toBe(1)
    expect(out.data?.turnOccurrenceId).toBe(sim.turnId)
    expect(sim.state.slots.map((x) => x.initiative)).toEqual([18, 16, 14, 12, 11, 10, 6])
    expect(sim.currentSlot.participantId).toBe(p1)
    expect(sim.participantSlot(p3).initiativeSource).toBe('dm')
  })
})

describe('progressive reveal, rounds and sticky collaboration unlock', () => {
  it('reveals entries as they act in round 1 and never shows hidden-only entries', () => {
    const { sim } = begun()
    const order = () => buildPublicProjection(sim.state, 1).order.map((e) => e.entryId)
    expect(order()).toEqual([sim.state.slots[0]!.id])
    advance(sim) // mage
    advance(sim) // hound
    advance(sim) // raiders
    expect(order()).toHaveLength(4)
    advance(sim) // hidden shade
    const pub = buildPublicProjection(sim.state, 1)
    expect(pub.turn?.current).toEqual({ kind: 'unrevealed' })
    expect(order()).toHaveLength(4)
    advance(sim) // p2
    advance(sim) // p3
    expect(buildPublicProjection(sim.state, 1).orderMode).toBe('progressive')
    advance(sim) // round 2
    expect(sim.state.round).toBe(2)
    const r2 = buildPublicProjection(sim.state, 1)
    expect(r2.orderMode).toBe('full')
    expect(r2.order).toHaveLength(6) // shade-only entry is never listed
    expect(r2.features.collaborationUnlocked).toBe(true)
  })

  it('keeps collaboration unlocked after the DM rewinds the round', () => {
    const { sim } = begun()
    sim.advanceTo(sim.state.slots[0]!.id) // already there
    for (let i = 0; i < 7; i++) advance(sim)
    const unlockedAt = sim.state.collaborationUnlockedAt
    expect(unlockedAt).not.toBeNull()
    sim.dm({ kind: 'round.set', expectedTurnOccurrenceId: sim.turnId, round: 1 })
    expect(sim.state.round).toBe(1)
    expect(sim.state.collaborationUnlockedAt).toBe(unlockedAt)
  })

  it('mints a unique occurrence id and seq for every turn start, including overrides', () => {
    const { sim } = begun()
    const ids = new Set<string>([sim.turnId])
    const seqs = [sim.state.turn!.seq]
    for (let i = 0; i < 20; i++) {
      advance(sim)
      ids.add(sim.turnId)
      seqs.push(sim.state.turn!.seq)
    }
    sim.dm({
      kind: 'turn.select',
      expectedTurnOccurrenceId: sim.turnId,
      slotId: sim.state.slots[0]!.id,
    })
    ids.add(sim.turnId)
    seqs.push(sim.state.turn!.seq)
    expect(ids.size).toBe(22)
    expect(seqs).toEqual([...seqs].sort((a, b) => a - b))
    expect(new Set(seqs).size).toBe(seqs.length)
    expect(sim.state.round).toBe(3)
  })
})

describe('player End Turn and guards', () => {
  it('lets only the active player end their own turn', () => {
    const { sim, p1, p2 } = begun()
    expect(
      sim.playerErr(p2, { kind: 'turn.end_mine', expectedTurnOccurrenceId: sim.turnId }).code,
    ).toBe('wrong_seat')
    const out = sim.player(p1, { kind: 'turn.end_mine', expectedTurnOccurrenceId: sim.turnId })
    expect(out.data?.turnOccurrenceId).toBe(sim.turnId)
    expect(sim.creature(sim.currentSlot.creatureIds[0]!).dmLabel).toBe('Placeholder Mage')
    expect(
      sim.playerErr(p1, { kind: 'turn.end_mine', expectedTurnOccurrenceId: sim.turnId }).code,
    ).toBe('not_active_turn')
  })

  it('treats a stale occurrence as stale (the pipeline turns it into a durable no-op)', () => {
    const { sim } = begun()
    const old = sim.turnId
    advance(sim)
    expect(sim.dmErr({ kind: 'turn.advance', expectedTurnOccurrenceId: old }).code).toBe(
      'stale_turn_occurrence',
    )
  })

  it('seat projections expose active/on-deck truthfully', () => {
    const { sim, p1 } = begun()
    const seats = buildSeatProjections(sim.state, 1)
    const mine = seats.find((x) => x.participantId === p1)!
    expect(mine.isActive).toBe(true)
    expect(mine.canEndTurn).toBe(true)
    expect(seats.filter((x) => x.isOnDeck)).toHaveLength(0) // next is the mage
  })
})

describe('defeated groups and pause', () => {
  it('skips a group only once every member is confirmed defeated', () => {
    const { sim } = begun()
    const raiders = sim.state.creatures.filter((c) => c.dmLabel.startsWith('Placeholder Raider'))
    const raiderSlot = sim.slotOf(raiders[0]!.id).id
    for (const r of raiders.slice(0, 2)) {
      sim.dm({ kind: 'creature.confirm_defeat', creatureId: r.id })
    }
    sim.advanceTo(raiderSlot)
    expect(sim.currentSlot.id).toBe(raiderSlot)
    sim.dm({ kind: 'creature.confirm_defeat', creatureId: raiders[2]!.id })
    sim.advanceTo(sim.state.slots[0]!.id)
    for (let i = 0; i < 6; i++) {
      advance(sim)
      expect(sim.currentSlot.id).not.toBe(raiderSlot)
    }
  })

  it('pauses the turn timer and blocks advancing while paused', () => {
    const { sim } = begun()
    sim.dm({ kind: 'encounter.pause' })
    expect(sim.state.turn!.pausedAt).not.toBeNull()
    expect(sim.dmErr({ kind: 'turn.advance', expectedTurnOccurrenceId: sim.turnId }).code).toBe(
      'invalid_lifecycle',
    )
    sim.tick(30)
    sim.dm({ kind: 'encounter.resume' })
    expect(sim.state.turn!.pausedAt).toBeNull()
    // two 1s command ticks (pause, rejected advance) + 30s
    expect(sim.state.turn!.accumulatedPauseMs).toBe(32_000)
  })
})

describe('legendary and villain interludes', () => {
  it('requires the interlude to be resolved before the next turn starts', () => {
    const sim = new Sim(soloLegendaryInterlude)
    expect(sim.dmErr({ kind: 'turn.advance', expectedTurnOccurrenceId: sim.turnId }).code).toBe(
      'interlude_pending',
    )
    expect(buildPublicProjection(sim.state, 1).turn?.betweenTurns).toBe(true)
  })

  it('does not hint at an interlude that only hidden creatures can use', () => {
    const sim = new Sim(soloLegendaryInterlude)
    sim.dm({ kind: 'creature.set_visibility', creatureId: C.colossus, visibility: 'hidden' })
    expect(sim.state.interlude).not.toBeNull()
    expect(buildPublicProjection(sim.state, 1).turn?.betweenTurns).toBe(false)
  })

  it('uses a legendary action, then offers the villain action, then starts the next turn', () => {
    const sim = new Sim(soloLegendaryInterlude)
    const after = sim.turnId
    sim.dm({
      kind: 'interlude.resolve',
      expectedTurnOccurrenceId: after,
      action: { kind: 'use', creatureId: C.colossus, abilityId: 'legendary_sweep' },
    })
    const colossus = sim.creature(C.colossus)
    expect(colossus.resources.legendary_pool).toEqual({ kind: 'counter', current: 1, max: 3 })
    expect(sim.state.interlude?.kind).toBe('villain')
    expect(sim.turnId).toBe(after) // no new turn yet
    const out = sim.dm({
      kind: 'interlude.resolve',
      expectedTurnOccurrenceId: after,
      action: { kind: 'use', creatureId: C.colossus, abilityId: 'villain_control' },
    })
    expect(sim.state.interlude).toBeNull()
    expect(sim.currentSlot.id).toBe(S.colossus)
    expect(out.data?.turnOccurrenceId).toBe(sim.turnId)
    // Start of the colossus's own turn: legendary pool refreshed, one recharge prompt (spent).
    expect(sim.creature(C.colossus).resources.legendary_pool).toEqual({
      kind: 'counter',
      current: 3,
      max: 3,
    })
    expect(sim.openPrompts('recharge_check')).toHaveLength(1)
  })

  it('rejects a second use of a villain action and the wrong action type', () => {
    const sim = new Sim(soloVillainInterlude)
    const t = sim.turnId
    expect(
      sim.dmErr({
        kind: 'interlude.resolve',
        expectedTurnOccurrenceId: t,
        action: { kind: 'use', creatureId: C.colossus, abilityId: 'villain_opener' },
      }).message,
    ).toMatch(/already used this encounter/)
    expect(
      sim.dmErr({
        kind: 'interlude.resolve',
        expectedTurnOccurrenceId: t,
        action: { kind: 'use', creatureId: C.colossus, abilityId: 'legendary_step' },
      }).code,
    ).toBe('invalid_command')
  })

  it('skipping keeps unused villain actions for a later round, one per round', () => {
    const sim = new Sim(soloVillainInterlude)
    sim.dm({
      kind: 'interlude.resolve',
      expectedTurnOccurrenceId: sim.turnId,
      action: { kind: 'skip' },
    })
    expect(sim.currentSlot.id).toBe(S.soloPc3)
    // Character Three ends: legendary first, then the villain window opens again (still unused).
    sim.player(P.pc3, { kind: 'turn.end_mine', expectedTurnOccurrenceId: sim.turnId })
    expect(sim.state.interlude?.kind).toBe('legendary')
    sim.dm({
      kind: 'interlude.resolve',
      expectedTurnOccurrenceId: sim.turnId,
      action: { kind: 'skip' },
    })
    expect(sim.state.interlude?.kind).toBe('villain')
    sim.dm({
      kind: 'interlude.resolve',
      expectedTurnOccurrenceId: sim.turnId,
      action: { kind: 'use', creatureId: C.colossus, abilityId: 'villain_ultimate' },
    })
    // Round 3 begins with Character One.
    expect(sim.state.round).toBe(3)
    sim.player(P.pc1, { kind: 'turn.end_mine', expectedTurnOccurrenceId: sim.turnId })
    sim.dm({
      kind: 'interlude.resolve',
      expectedTurnOccurrenceId: sim.turnId,
      action: { kind: 'skip' },
    })
    expect(sim.state.interlude?.kind).toBe('villain')
    expect(sim.state.interlude?.eligibleCreatureIds).toEqual([C.colossus])
  })

  it('opens no interlude when nothing applies (advance is one action)', () => {
    const sim = new Sim(soloLegendaryInterlude)
    sim.dm({
      kind: 'resource.set',
      creatureId: C.colossus,
      resourceId: 'legendary_pool',
      value: { kind: 'counter', current: 0 },
    })
    // Exhaust villain actions for this round.
    sim.dm({ kind: 'ability.mark_used', creatureId: C.colossus, abilityId: 'villain_control' })
    sim.dm({
      kind: 'interlude.resolve',
      expectedTurnOccurrenceId: sim.turnId,
      action: { kind: 'skip' },
    })
    expect(sim.state.interlude).toBeNull()
    expect(sim.currentSlot.id).toBe(S.colossus)
  })
})

describe('end-turn bonus action reminder', () => {
  function colossusTurn() {
    const sim = new Sim(soloLegendaryInterlude)
    sim.dm({
      kind: 'interlude.resolve',
      expectedTurnOccurrenceId: sim.turnId,
      action: { kind: 'skip' },
    })
    sim.dm({
      kind: 'interlude.resolve',
      expectedTurnOccurrenceId: sim.turnId,
      action: { kind: 'skip' },
    })
    expect(sim.currentSlot.id).toBe(S.colossus)
    return sim
  }

  it('reminds once about an unused core bonus action; a second press ends anyway', () => {
    const sim = colossusTurn()
    const t = sim.turnId
    const first = advance(sim)
    expect(first.data?.reminderPromptId).toBeDefined()
    expect(sim.turnId).toBe(t)
    expect(sim.state.turn!.endedAt).toBeNull()
    const reminder = sim.openPrompts('end_turn_reminder')
    expect(reminder).toHaveLength(1)
    expect(reminder[0]!.unusedAbilityIds).toEqual(['tail_flick'])
    advance(sim)
    expect(sim.turnId).not.toBe(t)
    expect(sim.state.prompts.find((p) => p.id === reminder[0]!.id)?.resolution?.outcome).toBe(
      'continued',
    )
  })

  it('does not remind when the bonus action was used', () => {
    const sim = colossusTurn()
    sim.dm({
      kind: 'ability.mark_used',
      creatureId: C.colossus,
      abilityId: 'tail_flick',
      expectedTurnOccurrenceId: sim.turnId,
    })
    const t = sim.turnId
    advance(sim)
    expect(sim.turnId).not.toBe(t)
    expect(sim.state.prompts.filter((p) => p.kind === 'end_turn_reminder')).toHaveLength(0)
  })
})
