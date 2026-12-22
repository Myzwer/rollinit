import { describe, expect, it } from 'vitest'
import { PublicProjectionV1, SeatProjectionV1 } from '../../src/schemas/projection'
import type { Command } from '../../src/schemas/commands'
import type { LiveStateV1 } from '../../src/schemas/live-state'
import { PREPARED_SKIRMISH } from '../../src/fixtures/library'
import { NS, fid } from '../../src/fixtures/ids'
import { lobbySim, type Ok, type Sim } from './support'

/**
 * Drives a full scripted session through the reducer and scans EVERY committed projection for
 * private data: hidden creatures, true labels, internal creature/ledger/prompt ids, HP, and
 * round-one entries that have not acted yet.
 */

function privateTokens(state: LiveStateV1): string[] {
  const hidden = state.creatures.filter((c) => c.visibility === 'hidden')
  return [
    ...hidden.map((c) => c.publicId),
    ...state.creatures.map((c) => c.id),
    ...state.creatures.map((c) => c.dmLabel),
    ...Object.keys(state.definitions),
    ...state.ledger.map((e) => e.id),
    ...state.prompts.map((p) => p.id),
    'Placeholder',
    'Lorem ipsum',
  ]
}

function scan(sim: Sim, out: Ok) {
  const docs = [out.projections.public, ...out.projections.seats]
  PublicProjectionV1.parse(out.projections.public)
  out.projections.seats.forEach((s) => SeatProjectionV1.parse(s))
  const text = JSON.stringify(docs)
  for (const token of privateTokens(sim.state)) {
    expect(text.includes(token), `leaked ${token}`).toBe(false)
  }
  expect(text).not.toMatch(/"(hp|max|temp|dmLabel|definitions|ledger|prompts|resources)"/)
  // Round one: entries that have not been revealed never appear.
  if (sim.state.round === 1) {
    for (const slot of sim.state.slots.filter((s) => !s.revealed)) {
      expect(text.includes(slot.id), `unrevealed slot ${slot.id}`).toBe(false)
    }
  }
}

describe('projection leak scan over a scripted session', () => {
  it('the scanner itself detects a hidden creature that slips into a projection', () => {
    const { sim, pid } = lobbySim(PREPARED_SKIRMISH)
    const out = sim.player(pid(fid(NS.participant, 1)), {
      kind: 'initiative.submit',
      initiative: 3,
    })
    const shade = sim.creatureByLabel('Placeholder Shade')
    const doctored = structuredClone(out)
    doctored.projections.public.name = `x ${shade.publicId}`
    expect(() => scan(sim, doctored)).toThrow(/leaked/)
  })

  it('never exposes hidden, unrevealed or private data in any committed projection', () => {
    const { sim, pid } = lobbySim(PREPARED_SKIRMISH)
    const [p1, p2, p3] = [1, 2, 3].map((n) => pid(fid(NS.participant, n))) as [
      string,
      string,
      string,
    ]
    const shade = sim.creatureByLabel('Placeholder Shade')
    const mage = sim.creatureByLabel('Placeholder Mage')
    const raider = sim.creatureByLabel('Placeholder Raider 1')

    const dm = (c: Command) => scan(sim, sim.dm(c))
    const player = (p: string, c: Command) => scan(sim, sim.player(p, c))
    const advance = () => dm({ kind: 'turn.advance', expectedTurnOccurrenceId: sim.turnId })

    player(p1, { kind: 'initiative.submit', initiative: 18 })
    player(p2, { kind: 'initiative.submit', initiative: 10 })
    player(p3, { kind: 'initiative.submit', initiative: 6 })
    dm({ kind: 'combat.begin' })
    player(p1, {
      kind: 'damage.submit',
      targetPublicId: mage.publicId,
      components: [{ type: 'slashing', amount: 9 }],
    })
    dm({ kind: 'ability.mark_used', creatureId: mage.id, abilityId: 'warding_veil' })
    player(p1, { kind: 'turn.end_mine', expectedTurnOccurrenceId: sim.turnId })
    player(p3, {
      kind: 'damage.submit',
      targetPublicId: mage.publicId,
      components: [
        { type: 'piercing', amount: 15 },
        { type: 'radiant', amount: 12 },
      ],
    })
    dm({
      kind: 'damage.submit',
      targetPublicId: shade.publicId,
      components: [{ type: 'radiant', amount: 6 }],
    })
    for (let i = 0; i < 4; i++) advance()
    player(p2, {
      kind: 'damage.submit',
      targetPublicId: raider.publicId,
      components: [{ type: 'bludgeoning', amount: 30 }],
    })
    dm({ kind: 'creature.confirm_defeat', creatureId: raider.id, markParticipantId: p2 })
    for (let i = 0; i < 8; i++) advance()
    expect(sim.state.round).toBe(2)
    dm({ kind: 'encounter.end', confirm: true, finishWithUnresolved: true })
    expect(sim.state.status).toBe('completed')
  })
})
