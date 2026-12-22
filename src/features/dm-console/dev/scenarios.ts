import { C, FIXTURE_STATES, NS, P, S, at, fid, occ } from '@/fixtures'
import type { DamageEntry, EffectiveComponent } from '@/schemas/damage'
import type { LiveStateV1 } from '@/schemas/live-state'

type FixtureScenarioName = keyof typeof FIXTURE_STATES

/**
 * DEV-ONLY preview scenarios for the DM console. The canonical fixtures (integration-lead owned)
 * do not contain an open concentration check, a flagged defeat or a creature's own turn with a
 * recharge roll, so these derive such states from canonical fixtures for visual review. They are
 * display data validated with the strict DmSnapshot schema, NOT engine output; the engine
 * workstream owns the real transitions. Candidates for promotion to canonical fixtures.
 */

type Mutable<T> = { -readonly [K in keyof T]: T[K] }

function addHit(
  s: Mutable<LiveStateV1>,
  o: {
    target: string
    by: string
    effective: EffectiveComponent[]
    round: number
    occurrence: number
    seconds: number
    cmd: number
  },
): DamageEntry {
  const target = s.creatures.find((c) => c.id === o.target)!
  const total = o.effective.reduce((a, b) => a + b.effective, 0)
  const hpAfter = Math.max(0, target.hp.current - total)
  const entry: DamageEntry = {
    id: fid(NS.ledger, s.nextLedgerSeq),
    seq: s.nextLedgerSeq,
    at: at(o.seconds),
    round: o.round,
    turnOccurrenceId: occ(o.occurrence),
    commandId: fid(NS.command, o.cmd),
    kind: 'damage',
    targetId: o.target,
    source: { kind: 'player', participantId: o.by },
    original: o.effective.map((c) => ({ type: c.type, amount: c.original })),
    status: 'resolved',
    effective: { components: o.effective, total },
    applied: {
      hpBefore: target.hp.current,
      hpAfter,
      tempBefore: 0,
      tempAfter: 0,
      overkill: Math.max(0, total - target.hp.current),
    },
    resolution: { kind: 'auto', by: 'system', at: at(o.seconds) },
  }
  target.hp.current = hpAfter
  if (hpAfter === 0 && target.defeat === 'none') target.defeat = 'flagged'
  s.ledger = [...s.ledger, entry]
  s.nextLedgerSeq += 1
  return entry
}

function concentrationCheck(): LiveStateV1 {
  const s = structuredClone(FIXTURE_STATES.skirmishRound2) as Mutable<LiveStateV1>
  const hit = addHit(s, {
    target: C.mage,
    by: P.pc1,
    effective: [{ type: 'fire', original: 8, effective: 4, modifier: 'resistance' }],
    round: 2,
    occurrence: 9,
    seconds: 290,
    cmd: 901,
  })
  s.prompts = [
    ...s.prompts,
    {
      id: fid(NS.prompt, 901),
      kind: 'concentration_check',
      status: 'open',
      priority: 'modal',
      creatureId: C.mage,
      createdAt: at(290),
      round: 2,
      damageEntryId: hit.id,
      abilityId: 'warding_veil',
      dc: 10,
      conSaveBonus: 5,
      neededRoll: 5,
    },
  ]
  return s
}

function defeatFlagged(): LiveStateV1 {
  const s = structuredClone(FIXTURE_STATES.skirmishRound2) as Mutable<LiveStateV1>
  addHit(s, {
    target: C.raider1,
    by: P.pc1,
    effective: [{ type: 'slashing', original: 9, effective: 9, modifier: 'none' }],
    round: 2,
    occurrence: 9,
    seconds: 300,
    cmd: 902,
  })
  s.prompts = [
    ...s.prompts,
    {
      id: fid(NS.prompt, 902),
      kind: 'defeat_confirmation',
      status: 'open',
      priority: 'attention',
      creatureId: C.raider1,
      createdAt: at(300),
      round: 2,
    },
  ]
  return s
}

function soloCreatureTurn(): LiveStateV1 {
  const s = structuredClone(FIXTURE_STATES.soloLegendaryInterlude) as Mutable<LiveStateV1>
  s.interlude = null
  s.turn = {
    occurrenceId: occ(107),
    seq: 6,
    slotId: S.colossus,
    round: 2,
    startedAt: at(360),
    pausedAt: null,
    accumulatedPauseMs: 0,
    endedAt: null,
  }
  s.nextTurnSeq = 7
  const colossus = s.creatures[0]!
  colossus.abilityUses = [
    ...colossus.abilityUses,
    { abilityId: 'slam', round: 2, turnOccurrenceId: occ(107), at: at(380) },
  ]
  s.prompts = [
    {
      id: fid(NS.prompt, 903),
      kind: 'recharge_check',
      status: 'open',
      priority: 'attention',
      creatureId: C.colossus,
      createdAt: at(360),
      round: 2,
      resourceId: 'breath_recharge',
      threshold: 5,
    },
  ]
  return s
}

export interface PreviewScenario {
  base: FixtureScenarioName
  derive?: () => LiveStateV1
}

export const PREVIEW_SCENARIOS: Record<string, PreviewScenario> = {
  ...Object.fromEntries(
    (Object.keys(FIXTURE_STATES) as FixtureScenarioName[]).map((name) => [name, { base: name }]),
  ),
  concentrationCheck: { base: 'skirmishRound2', derive: concentrationCheck },
  defeatFlagged: { base: 'skirmishRound2', derive: defeatFlagged },
  soloCreatureTurn: { base: 'soloLegendaryInterlude', derive: soloCreatureTurn },
}
