import { describe, expect, it } from 'vitest'
import { reactionAvailable } from '../../src/domain/selectors'
import { suggestionTransitions } from '../../src/domain/suggestions'
import { PUBLIC_IDS } from '../../src/fixtures/ids'
import { C, P, S, skirmishRound2 } from '../../src/fixtures/states'
import type { DamageEntry } from '../../src/schemas/damage'
import type { LiveStateV1 } from '../../src/schemas/live-state'
import { Sim } from './support'

const mutable = () => structuredClone(skirmishRound2) as LiveStateV1
const defOf = (s: LiveStateV1, creatureId: string) =>
  s.definitions[s.creatures.find((c) => c.id === creatureId)!.definitionKey]!

const mark = (sim: Sim, creatureId: string, abilityId: string) =>
  sim.dm({ kind: 'ability.mark_used', creatureId, abilityId })

describe('per-creature reaction tracking', () => {
  it('a marked reaction stays spent until that creature’s own turn starts', () => {
    const sim = new Sim(skirmishRound2)
    mark(sim, C.mage, 'counter_flicker')
    expect(reactionAvailable(sim.state, sim.creature(C.mage))).toBe(false)
    sim.tick(5)
    sim.advanceTo(S.mage)
    expect(reactionAvailable(sim.state, sim.creature(C.mage))).toBe(true)
    expect(sim.creature(C.mage).reaction.refreshedAt).toBe(sim.state.turn?.startedAt)
  })

  it('refreshes every member of a shared-initiative group individually', () => {
    const s = mutable()
    const mageReaction = defOf(s, C.mage).abilities.find((a) => a.id === 'counter_flicker')!
    defOf(s, C.raider1).abilities.push({ ...mageReaction, id: 'lorem_parry', name: 'Lorem Parry' })
    const sim = new Sim(s)
    mark(sim, C.raider1, 'lorem_parry')
    mark(sim, C.raider2, 'lorem_parry')
    expect(sim.creature(C.raider1).reaction.spent).toBe(true)
    expect(sim.creature(C.raider2).reaction.spent).toBe(true)
    expect(sim.creature(C.raider3).reaction.spent).toBe(false)
    sim.tick(5)
    sim.advanceTo(S.raiders)
    for (const id of [C.raider1, C.raider2, C.raider3]) {
      expect(sim.creature(id).reaction.spent, id).toBe(false)
    }
  })

  it('a manual turn correction (turn.select) refreshes the selected creatures', () => {
    const sim = new Sim(skirmishRound2)
    mark(sim, C.mage, 'counter_flicker')
    sim.tick(5)
    sim.dm({ kind: 'turn.select', expectedTurnOccurrenceId: sim.turnId, slotId: S.mage })
    expect(sim.creature(C.mage).reaction.spent).toBe(false)
  })

  it('undo restores availability, ignoring uses from before the last refresh', () => {
    const sim = new Sim(skirmishRound2)
    mark(sim, C.mage, 'counter_flicker')
    sim.dm({ kind: 'ability.undo_use', creatureId: C.mage, abilityId: 'counter_flicker' })
    expect(sim.creature(C.mage).reaction.spent).toBe(false)

    mark(sim, C.mage, 'counter_flicker')
    sim.tick(5)
    sim.advanceTo(S.mage)
    sim.tick(5)
    mark(sim, C.mage, 'counter_flicker')
    expect(sim.creature(C.mage).reaction.spent).toBe(true)
    sim.dm({ kind: 'ability.undo_use', creatureId: C.mage, abilityId: 'counter_flicker' })
    // The remaining use happened before this turn's refresh, so the reaction is available.
    expect(sim.creature(C.mage).reaction.spent).toBe(false)
  })
})

describe('HP ledger replay across max-HP changes', () => {
  it('voiding an early hit replays heals against the max in force at the time', () => {
    const sim = new Sim(skirmishRound2)
    const start = sim.creature(C.hound).hp
    expect(start.current).toBe(start.max)
    const first = sim.player(P.pc1, {
      kind: 'damage.submit',
      targetPublicId: PUBLIC_IDS.hound,
      components: [{ type: 'force', amount: 10 }],
    })
    sim.dm({ kind: 'hp.adjust', creatureId: C.hound, change: { kind: 'heal', amount: 25 } })
    expect(sim.creature(C.hound).hp.current).toBe(start.max)
    sim.dm({
      kind: 'hp.adjust',
      creatureId: C.hound,
      change: { kind: 'set', field: 'max', value: start.max + 20 },
    })
    const second = sim.player(P.pc1, {
      kind: 'damage.submit',
      targetPublicId: PUBLIC_IDS.hound,
      components: [{ type: 'force', amount: 4 }],
    })
    const e2 = sim.state.ledger.find((e) => e.id === second.data?.damageEntryId) as DamageEntry
    const e2Total = e2.effective!.total

    sim.dm({ kind: 'damage.void', damageEntryId: first.data!.damageEntryId as string })
    // Origin max was start.max: the heal clamps there, then the max rises without healing.
    expect(sim.creature(C.hound).hp).toMatchObject({
      max: start.max + 20,
      current: start.max - e2Total,
    })
    const heal = sim.state.ledger.find((e) => e.kind === 'heal' && e.targetId === C.hound)!
    expect(heal.kind !== 'void' && heal.applied).toMatchObject({
      maxBefore: start.max,
      maxAfter: start.max,
    })
  })
})

describe('explicit flat damage reductions', () => {
  function reducedHound() {
    const s = mutable()
    const def = defOf(s, C.hound)
    def.defenses = {
      resistances: { status: 'none' },
      immunities: { status: 'listed', types: ['poison'] },
      vulnerabilities: { status: 'none' },
      flatReductions: [
        {
          id: 'lorem_hide',
          text: 'Lorem ipsum hide.',
          amount: 3,
          damageTypes: ['slashing', 'piercing'],
        },
      ],
    }
    return new Sim(s)
  }

  it('applies once per hit before resistance, only to covered types', () => {
    const sim = reducedHound()
    const before = sim.creature(C.hound).hp.current
    const out = sim.player(P.pc1, {
      kind: 'damage.submit',
      targetPublicId: PUBLIC_IDS.hound,
      components: [
        { type: 'slashing', amount: 2 },
        { type: 'piercing', amount: 4 },
        { type: 'fire', amount: 6 },
        { type: 'poison', amount: 5 },
      ],
    })
    const e = sim.state.ledger.find((x) => x.id === out.data?.damageEntryId) as DamageEntry
    expect(e.effective?.components).toEqual([
      { type: 'slashing', original: 2, effective: 0, modifier: 'none', reduction: 2 },
      { type: 'piercing', original: 4, effective: 3, modifier: 'none', reduction: 1 },
      { type: 'fire', original: 6, effective: 6, modifier: 'none' },
      { type: 'poison', original: 5, effective: 0, modifier: 'immunity' },
    ])
    expect(sim.creature(C.hound).hp.current).toBe(before - 9)
  })
})

describe('suggestion turn-boundary transitions', () => {
  it('expires the ending participant turn and delivers at the recipient’s turn start', () => {
    const sim = new Sim(skirmishRound2)
    const atPc1 = structuredClone(sim.state)
    sim.advanceTo(S.mage)
    expect(suggestionTransitions(atPc1, sim.state)).toEqual({
      expire: [{ participantId: P.pc1, throughRound: 2 }],
      deliver: [],
      expireAll: false,
    })
    const beforePc2 = structuredClone(sim.state)
    sim.advanceTo(S.pc2)
    expect(suggestionTransitions(beforePc2, sim.state)?.deliver).toEqual([
      { participantId: P.pc2, round: 2 },
    ])
  })

  it('expires everything when the encounter ends', () => {
    const sim = new Sim(skirmishRound2)
    const prev = structuredClone(sim.state)
    sim.dm({ kind: 'encounter.end', confirm: true, finishWithUnresolved: true })
    expect(suggestionTransitions(prev, sim.state)).toEqual({
      expire: [],
      deliver: [],
      expireAll: true,
    })
  })
})
