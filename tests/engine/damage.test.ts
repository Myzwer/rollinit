import { describe, expect, it } from 'vitest'
import type { DamageEntry } from '../../src/schemas/damage'
import { buildPublicProjection, buildSeatProjections } from '../../src/domain/projection'
import { PUBLIC_IDS } from '../../src/fixtures/ids'
import { C, P, skirmishPendingDamage, skirmishRound1 } from '../../src/fixtures/states'
import { Sim } from './support'

const hit = (
  sim: Sim,
  participantId: string,
  targetPublicId: string,
  components: DamageEntry['original'],
) => sim.player(participantId, { kind: 'damage.submit', targetPublicId, components })

const entry = (sim: Sim, id: unknown) => sim.state.ledger.find((e) => e.id === id) as DamageEntry

describe('damage instances', () => {
  it('one mixed hit is one instance with types processed independently (fire resisted)', () => {
    const sim = new Sim(skirmishRound1)
    const out = hit(sim, P.pc2, PUBLIC_IDS.mage, [
      { type: 'piercing', amount: 15 },
      { type: 'fire', amount: 12 },
    ])
    expect(out.data?.status).toBe('applied')
    const e = entry(sim, out.data?.damageEntryId)
    expect(e.effective?.total).toBe(21)
    expect(e.source).toEqual({ kind: 'player', participantId: P.pc2 })
    expect(sim.creature(C.mage).hp.current).toBe(19)
    // one instance -> one concentration check, DC from that instance only
    const checks = sim.openPrompts('concentration_check')
    expect(checks).toHaveLength(1)
    expect(checks[0]).toMatchObject({ dc: 10, conSaveBonus: 5, neededRoll: 5 })
  })

  it('two separate hits create two checks (14 -> DC 10, 26 -> DC 13), never one combined DC', () => {
    const sim = new Sim(skirmishRound1)
    hit(sim, P.pc1, PUBLIC_IDS.mage, [{ type: 'slashing', amount: 14 }])
    hit(sim, P.pc3, PUBLIC_IDS.mage, [{ type: 'slashing', amount: 26 }])
    expect(sim.openPrompts('concentration_check').map((p) => p.dc)).toEqual([10, 13])
  })

  it('caps the DC at 30 and flags 0 HP for the DM without auto-defeat', () => {
    const sim = new Sim(skirmishRound1)
    hit(sim, P.pc1, PUBLIC_IDS.mage, [{ type: 'slashing', amount: 100 }])
    const mage = sim.creature(C.mage)
    expect(mage.hp.current).toBe(0)
    expect(mage.defeat).toBe('flagged')
    expect(sim.openPrompts('concentration_check')[0]?.dc).toBe(30)
    expect(sim.openPrompts('defeat_confirmation')).toHaveLength(1)
    const e = sim.state.ledger.at(-1) as DamageEntry
    expect(e.applied).toMatchObject({ hpBefore: 40, hpAfter: 0, overkill: 60 })
    // Still takes its turn until the DM confirms.
    expect(
      buildPublicProjection(sim.state, 1).creatures.find((c) => c.publicId === PUBLIC_IDS.mage)
        ?.defeated,
    ).toBe(false)
  })

  it('a lost save ends concentration, fires the cue and prevents later checks', () => {
    const sim = new Sim(skirmishRound1)
    hit(sim, P.pc1, PUBLIC_IDS.mage, [{ type: 'slashing', amount: 14 }])
    const [check] = sim.openPrompts('concentration_check')
    sim.dm({ kind: 'prompt.resolve', promptId: check!.id, resolution: { outcome: 'lost' } })
    expect(sim.creature(C.mage).concentration).toBeNull()
    expect(sim.openPrompts('cue').map((p) => p.triggerId)).toEqual(['veil_lost_cue'])
    hit(sim, P.pc1, PUBLIC_IDS.mage, [{ type: 'slashing', amount: 14 }])
    expect(sim.openPrompts('concentration_check')).toHaveLength(0)
  })

  it('rejects a lost answer that does not fit and closed prompts', () => {
    const sim = new Sim(skirmishRound1)
    hit(sim, P.pc1, PUBLIC_IDS.mage, [{ type: 'slashing', amount: 14 }])
    const [check] = sim.openPrompts('concentration_check')
    expect(
      sim.dmErr({
        kind: 'prompt.resolve',
        promptId: check!.id,
        resolution: { outcome: 'recharged' },
      }).code,
    ).toBe('invalid_command')
    sim.dm({ kind: 'prompt.resolve', promptId: check!.id, resolution: { outcome: 'maintained' } })
    expect(
      sim.dmErr({ kind: 'prompt.resolve', promptId: check!.id, resolution: { outcome: 'lost' } })
        .code,
    ).toBe('invalid_command')
    expect(sim.creature(C.mage).concentration).not.toBeNull()
  })
})

describe('temp HP, voids and replay', () => {
  function tempHpSim() {
    const sim = new Sim(skirmishRound1)
    const id = C.raider2
    sim.dm({ kind: 'hp.adjust', creatureId: id, change: { kind: 'set', field: 'max', value: 80 } })
    sim.dm({
      kind: 'hp.adjust',
      creatureId: id,
      change: { kind: 'set', field: 'current', value: 80 },
    })
    sim.dm({ kind: 'hp.adjust', creatureId: id, change: { kind: 'set', field: 'temp', value: 10 } })
    return sim
  }

  it('80 HP + 10 temp, hits 15 then 20 -> 55 HP / 0 temp', () => {
    const sim = tempHpSim()
    hit(sim, P.pc1, PUBLIC_IDS.raider2, [{ type: 'slashing', amount: 15 }])
    hit(sim, P.pc1, PUBLIC_IDS.raider2, [{ type: 'slashing', amount: 20 }])
    expect(sim.creature(C.raider2).hp).toEqual({ current: 55, max: 80, temp: 0 })
  })

  it('voiding the first hit replays the second -> 70 HP / 0 temp', () => {
    const sim = tempHpSim()
    const first = hit(sim, P.pc1, PUBLIC_IDS.raider2, [{ type: 'slashing', amount: 15 }])
    const second = hit(sim, P.pc1, PUBLIC_IDS.raider2, [{ type: 'slashing', amount: 20 }])
    sim.dm({ kind: 'damage.void', damageEntryId: first.data!.damageEntryId as string })
    expect(sim.creature(C.raider2).hp).toEqual({ current: 70, max: 80, temp: 0 })
    expect(entry(sim, first.data!.damageEntryId).status).toBe('voided')
    expect(entry(sim, second.data!.damageEntryId).applied).toMatchObject({
      hpBefore: 80,
      hpAfter: 70,
      tempBefore: 10,
      tempAfter: 0,
    })
    const voids = sim.state.ledger.filter((e) => e.kind === 'void')
    expect(voids).toHaveLength(1)
    // voided damage no longer counts publicly
    const pub = buildPublicProjection(sim.state, 1)
    expect(pub.creatures.find((c) => c.publicId === PUBLIC_IDS.raider2)?.confirmedDamage).toBe(20)
  })

  it('caps healing at max HP and un-flags a creature healed above 0', () => {
    const sim = new Sim(skirmishRound1)
    hit(sim, P.pc1, PUBLIC_IDS.raider3, [{ type: 'slashing', amount: 30 }])
    expect(sim.creature(C.raider3).defeat).toBe('flagged')
    sim.dm({ kind: 'hp.adjust', creatureId: C.raider3, change: { kind: 'heal', amount: 500 } })
    expect(sim.creature(C.raider3).hp.current).toBe(22)
    expect(sim.creature(C.raider3).defeat).toBe('none')
    expect(sim.openPrompts('defeat_confirmation')).toHaveLength(0)
  })

  it('cannot void twice', () => {
    const sim = new Sim(skirmishRound1)
    const h = hit(sim, P.pc1, PUBLIC_IDS.raider3, [{ type: 'slashing', amount: 3 }])
    sim.dm({ kind: 'damage.void', damageEntryId: h.data!.damageEntryId as string })
    expect(
      sim.dmErr({ kind: 'damage.void', damageEntryId: h.data!.damageEntryId as string }).code,
    ).toBe('invalid_command')
  })
})

describe('corrections', () => {
  it('a correction after a resolved save is flagged for DM review, not replayed', () => {
    const sim = new Sim(skirmishRound1)
    const h = hit(sim, P.pc1, PUBLIC_IDS.mage, [{ type: 'slashing', amount: 26 }])
    const [check] = sim.openPrompts('concentration_check')
    sim.dm({ kind: 'prompt.resolve', promptId: check!.id, resolution: { outcome: 'maintained' } })
    const out = sim.dm({
      kind: 'damage.correct',
      damageEntryId: h.data!.damageEntryId as string,
      components: [{ type: 'slashing', amount: 36 }],
    })
    expect(sim.creature(C.mage).hp.current).toBe(4)
    expect(sim.creature(C.mage).concentration).not.toBeNull()
    expect(sim.openPrompts('concentration_check')).toHaveLength(0)
    const [review] = sim.openPrompts('correction_review')
    expect(review?.affectedPromptIds).toEqual([check!.id])
    expect(out.data?.reviewPromptIds).toEqual([review!.id])
    const replacement = entry(sim, out.data?.damageEntryId)
    expect(replacement.source).toEqual({ kind: 'player', participantId: P.pc1 })
    expect(entry(sim, h.data!.damageEntryId).reviewFlag?.promptIds).toEqual([check!.id])
  })

  it('re-issues an undecided check with the corrected DC', () => {
    const sim = new Sim(skirmishRound1)
    const h = hit(sim, P.pc1, PUBLIC_IDS.mage, [{ type: 'slashing', amount: 26 }])
    sim.dm({
      kind: 'damage.correct',
      damageEntryId: h.data!.damageEntryId as string,
      components: [{ type: 'slashing', amount: 34 }],
    })
    expect(sim.openPrompts('concentration_check').map((p) => p.dc)).toEqual([17])
    expect(sim.openPrompts('correction_review')).toHaveLength(0)
  })
})

describe('pending conditional damage', () => {
  it('applies the conditional option, closes the prompt and fires the radiant cue', () => {
    const sim = new Sim(skirmishPendingDamage)
    const pending = sim.state.ledger.find(
      (e) => e.kind === 'damage' && e.status === 'pending',
    ) as DamageEntry
    sim.dm({
      kind: 'damage.resolve',
      damageEntryId: pending.id,
      resolution: { kind: 'apply_option', optionId: 'shadow_ward' },
    })
    const e = entry(sim, pending.id)
    expect(e.status).toBe('resolved')
    expect(e.effective?.total).toBe(5)
    expect(sim.creature(C.shade).hp.current).toBe(40)
    expect(sim.openPrompts('damage_adjudication')).toHaveLength(0)
    expect(sim.openPrompts('cue').map((p) => p.triggerId)).toContain('radiant_flare_cue')
  })

  it('apply normal and manual override each resolve exactly once', () => {
    const sim = new Sim(skirmishPendingDamage)
    const pending = sim.state.ledger.find(
      (e) => e.kind === 'damage' && e.status === 'pending',
    ) as DamageEntry
    sim.dm({
      kind: 'damage.resolve',
      damageEntryId: pending.id,
      resolution: { kind: 'manual_override', components: [{ type: 'radiant', effective: 7 }] },
    })
    expect(entry(sim, pending.id).effective?.components[0]).toMatchObject({
      original: 10,
      effective: 7,
      modifier: 'manual',
    })
    expect(
      sim.dmErr({
        kind: 'damage.resolve',
        damageEntryId: pending.id,
        resolution: { kind: 'apply_normal' },
      }).code,
    ).toBe('invalid_command')
  })

  it('a newly submitted radiant hit pends, and players only see a neutral status', () => {
    const sim = new Sim(skirmishPendingDamage)
    const out = hit(sim, P.pc1, PUBLIC_IDS.shade, [{ type: 'radiant', amount: 8 }])
    expect(out.data?.status).toBe('pending')
    expect(sim.creature(C.shade).hp.current).toBe(45)
    const seat = buildSeatProjections(sim.state, 1).find((s) => s.participantId === P.pc1)!
    expect(seat.submissions[0]?.status).toBe('pending')
    const pub = buildPublicProjection(sim.state, 1)
    expect(pub.creatures.find((c) => c.publicId === PUBLIC_IDS.shade)?.confirmedDamage).toBe(0)
  })

  it('withdrawing pending damage marks it rejected for the submitting player', () => {
    const sim = new Sim(skirmishPendingDamage)
    const pending = sim.state.ledger.find(
      (e) => e.kind === 'damage' && e.status === 'pending',
    ) as DamageEntry
    sim.dm({ kind: 'damage.void', damageEntryId: pending.id })
    expect(entry(sim, pending.id).status).toBe('rejected')
    expect(sim.creature(C.shade).hp.current).toBe(45)
    const seat = buildSeatProjections(sim.state, 1).find((s) => s.participantId === P.pc3)!
    expect(seat.submissions[0]?.status).toBe('rejected')
    expect(sim.openPrompts('damage_adjudication')).toHaveLength(0)
  })

  it('pending damage cannot be dismissed away', () => {
    const sim = new Sim(skirmishPendingDamage)
    const [p] = sim.openPrompts('damage_adjudication')
    expect(sim.dmErr({ kind: 'prompt.dismiss', promptId: p!.id }).code).toBe('invalid_command')
  })
})

describe('targeting rules', () => {
  it('hidden and nonexistent targets are indistinguishable to players', () => {
    const sim = new Sim(skirmishRound1)
    const hidden = sim.playerErr(P.pc1, {
      kind: 'damage.submit',
      targetPublicId: PUBLIC_IDS.shade,
      components: [{ type: 'fire', amount: 5 }],
    })
    const missing = sim.playerErr(P.pc1, {
      kind: 'damage.submit',
      targetPublicId: 'c_DoesNotExist00',
      components: [{ type: 'fire', amount: 5 }],
    })
    expect(hidden).toEqual(missing)
    expect(hidden.code).toBe('target_not_found')
  })

  it('rejects player hits on confirmed-defeated targets and on-behalf attribution', () => {
    const sim = new Sim(skirmishRound1)
    sim.dm({ kind: 'creature.confirm_defeat', creatureId: C.raider1 })
    expect(
      sim.playerErr(P.pc1, {
        kind: 'damage.submit',
        targetPublicId: PUBLIC_IDS.raider1,
        components: [{ type: 'fire', amount: 5 }],
      }).code,
    ).toBe('forbidden')
    expect(
      sim.playerErr(P.pc1, {
        kind: 'damage.submit',
        targetPublicId: PUBLIC_IDS.raider2,
        components: [{ type: 'fire', amount: 5 }],
        onBehalfOfAllyId: C.hound,
      }).code,
    ).toBe('forbidden')
  })

  it('the DM can report ally damage to an enemy and damage to an ally', () => {
    const sim = new Sim(skirmishRound1)
    const out = sim.dm({
      kind: 'damage.submit',
      targetPublicId: PUBLIC_IDS.raider2,
      components: [{ type: 'piercing', amount: 6 }],
      onBehalfOfAllyId: C.hound,
    })
    expect(entry(sim, out.data?.damageEntryId).source).toEqual({
      kind: 'dm_ally',
      creatureId: C.hound,
    })
    sim.dm({
      kind: 'damage.submit',
      targetPublicId: PUBLIC_IDS.hound,
      components: [{ type: 'slashing', amount: 4 }],
    })
    expect(sim.creature(C.hound).hp.current).toBe(14)
    // the DM can also hit a hidden creature
    sim.dm({
      kind: 'damage.submit',
      targetPublicId: PUBLIC_IDS.shade,
      components: [{ type: 'necrotic', amount: 9 }],
    })
    expect(sim.creature(C.shade).hp.current).toBe(41)
  })

  it('players cannot correct, void or adjust HP', () => {
    const sim = new Sim(skirmishRound1)
    const id = sim.state.ledger[0]!.id
    expect(sim.playerErr(P.pc1, { kind: 'damage.void', damageEntryId: id }).code).toBe('forbidden')
    expect(
      sim.playerErr(P.pc1, {
        kind: 'hp.adjust',
        creatureId: C.raider1,
        change: { kind: 'heal', amount: 1 },
      }).code,
    ).toBe('forbidden')
  })
})
