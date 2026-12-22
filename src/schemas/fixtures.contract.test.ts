import { describe, expect, it } from 'vitest'
import {
  COMMAND_EXAMPLES,
  FIXTURE_CREATURES,
  FIXTURE_PROJECTIONS,
  FIXTURE_STATES,
  LIBRARY_RECORDS,
  PARTY_ROSTER,
  PREPARED_RAIDERS_INDIVIDUAL,
  PREPARED_SKIRMISH,
} from '../fixtures'
import {
  CreatureDefinitionV1,
  CreatureRecordV1,
  LiveStateV1,
  PartyCharacterV1,
  PreparedEncounterV1,
  PublicProjectionV1,
  SeatProjectionV1,
  Command,
  COMMAND_META,
  COMMAND_KINDS,
} from './index'

function issues(r: { success: boolean; error?: { issues: unknown[] } }) {
  return r.success ? [] : JSON.stringify(r.error?.issues, null, 1)
}

describe('synthetic fixtures conform to the canonical schemas', () => {
  it.each(Object.entries(FIXTURE_CREATURES))('creature %s validates', (_name, def) => {
    const r = CreatureDefinitionV1.safeParse(def)
    expect(issues(r)).toEqual([])
  })

  it.each(Object.entries(LIBRARY_RECORDS))('library record %s validates', (_n, rec) => {
    expect(issues(CreatureRecordV1.safeParse(rec))).toEqual([])
  })

  it('roster and prepared encounters validate', () => {
    for (const p of PARTY_ROSTER) expect(issues(PartyCharacterV1.safeParse(p))).toEqual([])
    expect(issues(PreparedEncounterV1.safeParse(PREPARED_SKIRMISH))).toEqual([])
    expect(issues(PreparedEncounterV1.safeParse(PREPARED_RAIDERS_INDIVIDUAL))).toEqual([])
  })

  it.each(Object.entries(FIXTURE_STATES))('live state %s validates', (_n, state) => {
    expect(issues(LiveStateV1.safeParse(state))).toEqual([])
  })

  it.each(Object.entries(FIXTURE_PROJECTIONS))('projections for %s validate', (_n, p) => {
    expect(issues(PublicProjectionV1.safeParse(p.public))).toEqual([])
    for (const seat of p.seats) expect(issues(SeatProjectionV1.safeParse(seat))).toEqual([])
  })
})

describe('command registry', () => {
  it('has a valid example and metadata for every command kind', () => {
    for (const kind of COMMAND_KINDS) {
      const example = COMMAND_EXAMPLES[kind]
      expect(example, kind).toBeDefined()
      expect(issues(Command.safeParse(example)), kind).toEqual([])
      expect(COMMAND_META[kind], kind).toBeDefined()
    }
    expect(Object.keys(COMMAND_META).sort()).toEqual([...COMMAND_KINDS].sort())
  })
})
