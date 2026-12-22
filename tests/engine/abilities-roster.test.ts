import { describe, expect, it } from 'vitest'
import { abilityAvailability, reactionAvailable } from '../../src/domain/selectors'
import { buildPublicProjection } from '../../src/domain/projection'
import { encounterStats } from '../../src/domain/stats'
import { placeholderRaider } from '../../src/fixtures/creatures'
import { LIBRARY_RECORDS } from '../../src/fixtures/library'
import { NS, PUBLIC_IDS, fid } from '../../src/fixtures/ids'
import {
  C,
  P,
  S,
  skirmishPendingDamage,
  skirmishRound1,
  soloLegendaryInterlude,
} from '../../src/fixtures/states'
import { Sim } from './support'

const ability = (sim: Sim, creatureId: string, id: string) =>
  sim.state.definitions[sim.creature(creatureId).definitionKey]!.abilities.find((a) => a.id === id)!

describe('abilities and resources', () => {
  it('spends a generic pool, rejects overspend and refunds on undo', () => {
    const sim = new Sim(skirmishRound1) // mage: 2 of 3 slots left
    sim.dm({ kind: 'ability.mark_used', creatureId: C.mage, abilityId: 'flame_burst' })
    sim.dm({ kind: 'ability.mark_used', creatureId: C.mage, abilityId: 'flame_burst' })
    expect(sim.creature(C.mage).resources.spell_slots).toEqual({
      kind: 'counter',
      current: 0,
      max: 3,
    })
    expect(
      sim.dmErr({ kind: 'ability.mark_used', creatureId: C.mage, abilityId: 'flame_burst' }).code,
    ).toBe('invalid_command')
    sim.dm({ kind: 'ability.undo_use', creatureId: C.mage, abilityId: 'flame_burst' })
    expect(sim.creature(C.mage).resources.spell_slots).toMatchObject({ current: 1 })
    expect(
      sim.creature(C.mage).abilityUses.filter((u) => u.abilityId === 'flame_burst'),
    ).toHaveLength(1)
  })

  it('records round and occurrence of a use', () => {
    const sim = new Sim(skirmishRound1)
    sim.dm({ kind: 'ability.mark_used', creatureId: C.raider1, abilityId: 'blade_strike' })
    expect(sim.creature(C.raider1).abilityUses.at(-1)).toMatchObject({
      abilityId: 'blade_strike',
      round: 1,
      turnOccurrenceId: sim.turnId,
    })
  })

  it('a concentration ability replaces the previous concentration and adds its reminder', () => {
    const sim = new Sim(skirmishRound1)
    sim.dm({
      kind: 'concentration.set',
      creatureId: C.mage,
      action: { kind: 'start', abilityId: null, label: 'Lorem effect' },
    })
    expect(sim.creature(C.mage).concentration?.label).toBe('Lorem effect')
    // replacing the veil fires its "concentration ended" cue
    expect(sim.openPrompts('cue').map((p) => p.triggerId)).toEqual(['veil_lost_cue'])
    sim.dm({ kind: 'ability.mark_used', creatureId: C.mage, abilityId: 'warding_veil' })
    const mage = sim.creature(C.mage)
    expect(mage.concentration?.abilityId).toBe('warding_veil')
    expect(mage.ongoing.map((o) => o.abilityId)).toEqual(['warding_veil'])
    sim.dm({ kind: 'concentration.set', creatureId: C.mage, action: { kind: 'end' } })
    expect(sim.creature(C.mage).ongoing).toEqual([])
  })

  it('reminds about an ongoing effect at the start of the creature turn', () => {
    const sim = new Sim(skirmishRound1)
    sim.dm({ kind: 'ability.mark_used', creatureId: C.mage, abilityId: 'warding_veil' })
    sim.advanceTo(S.mage)
    const [reminder] = sim.openPrompts('ongoing_effect')
    expect(reminder?.abilityId).toBe('warding_veil')
    sim.dm({ kind: 'prompt.resolve', promptId: reminder!.id, resolution: { outcome: 'lost' } })
    expect(sim.creature(C.mage).concentration).toBeNull()
  })

  it('recharge: spent until the DM records the physical roll', () => {
    const sim = new Sim(soloLegendaryInterlude)
    const breath = ability(sim, C.colossus, 'breath_wave')
    expect(abilityAvailability(sim.state, sim.creature(C.colossus), breath).status).toBe(
      'recharging',
    )
    expect(
      sim.dmErr({ kind: 'ability.mark_used', creatureId: C.colossus, abilityId: 'breath_wave' })
        .message,
    ).toMatch(/has not recharged/)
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
    const [roll] = sim.openPrompts('recharge_check')
    expect(roll).toMatchObject({ resourceId: 'breath_recharge', threshold: 5 })
    sim.dm({ kind: 'prompt.resolve', promptId: roll!.id, resolution: { outcome: 'recharged' } })
    expect(sim.creature(C.colossus).resources.breath_recharge).toEqual({
      kind: 'recharge',
      ready: true,
    })
  })

  it('does not prompt recharge when the ability is ready', () => {
    const sim = new Sim(soloLegendaryInterlude)
    sim.dm({
      kind: 'resource.set',
      creatureId: C.colossus,
      resourceId: 'breath_recharge',
      value: { kind: 'recharge', ready: true },
    })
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
    expect(sim.openPrompts('recharge_check')).toHaveLength(0)
  })

  it('resource overrides are bounded', () => {
    const sim = new Sim(soloLegendaryInterlude)
    expect(
      sim.dmErr({
        kind: 'resource.set',
        creatureId: C.colossus,
        resourceId: 'legendary_resist',
        value: { kind: 'counter', current: 4 },
      }).code,
    ).toBe('invalid_command')
    sim.dm({
      kind: 'resource.set',
      creatureId: C.colossus,
      resourceId: 'legendary_resist',
      value: { kind: 'counter', current: 2 },
    })
    expect(sim.creature(C.colossus).resources.legendary_resist).toMatchObject({ current: 2 })
  })

  it('a reaction shows used until the creature starts its next turn', () => {
    const sim = new Sim(skirmishRound1)
    const flicker = ability(sim, C.mage, 'counter_flicker')
    sim.dm({ kind: 'ability.mark_used', creatureId: C.mage, abilityId: 'counter_flicker' })
    expect(reactionAvailable(sim.state, sim.creature(C.mage))).toBe(false)
    expect(abilityAvailability(sim.state, sim.creature(C.mage), flicker).status).toBe(
      'reaction_used',
    )
    sim.advanceTo(S.mage)
    expect(reactionAvailable(sim.state, sim.creature(C.mage))).toBe(true)
  })

  it('the DM can mark a villain action outside an interlude, still once per encounter', () => {
    const sim = new Sim(soloLegendaryInterlude)
    sim.dm({ kind: 'ability.mark_used', creatureId: C.colossus, abilityId: 'villain_control' })
    expect(
      sim.dmErr({ kind: 'ability.mark_used', creatureId: C.colossus, abilityId: 'villain_control' })
        .message,
    ).toMatch(/already used this encounter/)
    sim.dm({ kind: 'ability.undo_use', creatureId: C.colossus, abilityId: 'villain_control' })
    const s = sim.creature(C.colossus).resources.villain_set
    expect(s).toEqual({
      kind: 'villain_actions',
      usedAbilityIds: ['villain_opener'],
      lastUsedRound: 1,
    })
  })
})

describe('roster overrides', () => {
  it('adds a library creature mid-combat as a snapshot with a generic label', () => {
    const sim = new Sim(skirmishRound1)
    sim.library.set(LIBRARY_RECORDS.raider.id, structuredClone(placeholderRaider))
    expect(
      sim.dmErr({
        kind: 'creature.add',
        creatureRecordId: LIBRARY_RECORDS.raider.id,
        count: 2,
        allegiance: 'enemy',
        visibility: 'visible',
        grouping: 'shared',
      }).message,
    ).toMatch(/initiative/)
    const out = sim.dm({
      kind: 'creature.add',
      creatureRecordId: LIBRARY_RECORDS.raider.id,
      count: 2,
      allegiance: 'enemy',
      visibility: 'visible',
      grouping: 'shared',
      initiative: 15,
    })
    const ids = out.data?.creatureIds as string[]
    expect(ids).toHaveLength(2)
    const added = ids.map((id) => sim.creature(id))
    expect(added.map((c) => c.publicLabel)).toEqual(['Enemy 7', 'Enemy 8'])
    expect(new Set(added.map((c) => c.slotId)).size).toBe(1)
    expect(sim.state.slots.map((s) => s.initiative)).toEqual([18, 16, 15, 14, 12, 11, 10, 8, 6])
    // later library edits never reach the running encounter
    sim.library.get(LIBRARY_RECORDS.raider.id)!.hp.average = 999
    expect(sim.state.definitions[added[0]!.definitionKey]!.hp.average).toBe(22)
  })

  it('rejects unknown and invalid library records', () => {
    const sim = new Sim(skirmishRound1)
    const missing = fid(NS.library, 99)
    expect(
      sim.dmErr({
        kind: 'creature.add',
        creatureRecordId: missing,
        count: 1,
        allegiance: 'enemy',
        visibility: 'visible',
        grouping: 'individual',
        initiative: 3,
      }).code,
    ).toBe('target_not_found')
    sim.library.set(missing, { ...placeholderRaider, abilities: 'nope' } as never)
    expect(
      sim.dmErr({
        kind: 'creature.add',
        creatureRecordId: missing,
        count: 1,
        allegiance: 'enemy',
        visibility: 'visible',
        grouping: 'individual',
        initiative: 3,
      }).code,
    ).toBe('invalid_command')
  })

  it('applies unknown defenses at face value with a marker, without pending', () => {
    const sim = new Sim(skirmishRound1)
    const rec = fid(NS.library, 98)
    sim.library.set(rec, {
      ...placeholderRaider,
      defenses: { ...placeholderRaider.defenses, resistances: { status: 'unknown' } },
    })
    const out = sim.dm({
      kind: 'creature.add',
      creatureRecordId: rec,
      count: 1,
      allegiance: 'enemy',
      visibility: 'visible',
      grouping: 'individual',
      initiative: 3,
    })
    const publicId = (out.data?.publicIds as string[])[0]!
    const hit = sim.player(P.pc1, {
      kind: 'damage.submit',
      targetPublicId: publicId,
      components: [{ type: 'cold', amount: 9 }],
    })
    expect(hit.data?.status).toBe('applied')
    const e = sim.state.ledger.find((x) => x.id === hit.data?.damageEntryId)
    expect(e?.kind === 'damage' && e.effective?.components[0]?.modifier).toBe('defenses_unknown')
  })

  it('duplicates with fresh HP/resources into the same turn, and removes mistakes only', () => {
    const sim = new Sim(skirmishRound1)
    const out = sim.dm({ kind: 'creature.duplicate', creatureId: C.raider1, visibility: 'hidden' })
    const copy = sim.creature(out.data?.creatureId as string)
    expect(copy.hp).toEqual({ current: 22, max: 22, temp: 0 })
    expect(copy.slotId).toBe(S.raiders)
    expect(copy.visibility).toBe('hidden')
    expect(
      sim.dmErr({ kind: 'creature.remove', creatureId: C.raider1, confirm: true }).message,
    ).toMatch(/damage history/)
    sim.dm({ kind: 'creature.remove', creatureId: copy.id, confirm: true })
    expect(sim.state.creatures.some((c) => c.id === copy.id)).toBe(false)
    sim.dm({ kind: 'creature.remove', creatureId: C.reinforcement, confirm: true })
    expect(sim.state.slots.some((s) => s.id === S.reinforcement)).toBe(false)
  })

  it('splits a creature off a shared group and joins it back', () => {
    const sim = new Sim(skirmishRound1)
    sim.dm({
      kind: 'slot.regroup',
      creatureId: C.raider3,
      target: { kind: 'own_slot', initiative: 5 },
    })
    const own = sim.slotOf(C.raider3)
    expect(own.id).not.toBe(S.raiders)
    expect(own.revealed).toBe(true)
    expect(sim.state.slots.at(-1)!.id).toBe(own.id)
    sim.dm({
      kind: 'slot.regroup',
      creatureId: C.raider3,
      target: { kind: 'join_slot', slotId: S.raiders },
    })
    expect(sim.slotOf(C.raider3).id).toBe(S.raiders)
    expect(sim.state.slots.some((s) => s.id === own.id)).toBe(false)
  })

  it('reveal/hide and relabel are reflected in the public projection', () => {
    const sim = new Sim(skirmishRound1)
    const has = () =>
      buildPublicProjection(sim.state, 1).creatures.some((c) => c.publicId === PUBLIC_IDS.shade)
    expect(has()).toBe(false)
    sim.dm({ kind: 'creature.set_visibility', creatureId: C.shade, visibility: 'visible' })
    expect(has()).toBe(true)
    sim.dm({ kind: 'creature.set_public_label', creatureId: C.shade, label: 'Lorem Shape' })
    expect(
      buildPublicProjection(sim.state, 1).creatures.find((c) => c.publicId === PUBLIC_IDS.shade)
        ?.label,
    ).toBe('Lorem Shape')
    expect(sim.creature(C.shade).dmLabel).toBe('Placeholder Shade')
  })
})

describe('defeat, restore and completion', () => {
  it('confirms defeat with an optional award, restores, and never auto-skips before confirmation', () => {
    const sim = new Sim(skirmishRound1)
    sim.player(P.pc1, {
      kind: 'damage.submit',
      targetPublicId: PUBLIC_IDS.mage,
      components: [{ type: 'slashing', amount: 50 }],
    })
    expect(sim.creature(C.mage).defeat).toBe('flagged')
    sim.dm({ kind: 'creature.confirm_defeat', creatureId: C.mage, markParticipantId: P.pc1 })
    const mage = sim.creature(C.mage)
    expect(mage.defeat).toBe('confirmed')
    expect(mage.concentration).toBeNull()
    expect(sim.state.award).toMatchObject({ participantId: P.pc1, creatureId: C.mage })
    expect(sim.openPrompts('defeat_confirmation')).toHaveLength(0)
    expect(sim.dmErr({ kind: 'creature.restore', creatureId: C.mage }).message).toMatch(
      /Enter the HP/,
    )
    sim.dm({ kind: 'creature.restore', creatureId: C.mage, hp: 5 })
    expect(sim.creature(C.mage)).toMatchObject({ defeat: 'none', hp: { current: 5 } })
    expect(sim.state.ledger.at(-1)).toMatchObject({ kind: 'hp_set', field: 'current', value: 5 })
  })

  it('award respects the Make Your Mark toggle', () => {
    const sim = new Sim(skirmishRound1)
    sim.dm({ kind: 'features.set', patch: { makeYourMark: false } })
    expect(sim.dmErr({ kind: 'award.set', award: { participantId: P.pc2 } }).code).toBe(
      'feature_disabled',
    )
  })

  it('ending with pending damage needs an explicit finish; recap and stats are derived', () => {
    const sim = new Sim(skirmishPendingDamage)
    expect(sim.dmErr({ kind: 'encounter.end', confirm: true }).code).toBe('unresolved_items')
    sim.dm({ kind: 'encounter.end', confirm: true, finishWithUnresolved: true })
    expect(sim.state.status).toBe('completed')
    expect(sim.state.completedAt).not.toBeNull()
    expect(sim.openPrompts()).toHaveLength(0)
    const pub = buildPublicProjection(sim.state, 1)
    expect(pub.recap?.totalPartyDamage).toBe(15 + 27)
    expect(pub.recap?.largestHit).toEqual({ participantIds: [P.pc2], amount: 27 })
    const stats = encounterStats(sim.state)
    expect(stats.pendingHits).toBe(1)
    expect(stats.participants.find((p) => p.participantId === P.pc1)?.hits).toBe(2)
    // no further mechanical commands after completion
    expect(
      sim.dmErr({ kind: 'hp.adjust', creatureId: C.mage, change: { kind: 'heal', amount: 1 } })
        .code,
    ).toBe('invalid_lifecycle')
    // the award can still be set after completion
    sim.dm({ kind: 'award.set', award: { participantId: P.pc3 } })
  })

  it('abandons from any live state', () => {
    const sim = new Sim(skirmishRound1)
    sim.dm({ kind: 'encounter.abandon', confirm: true })
    expect(sim.state.status).toBe('abandoned')
  })
})
