import { describe, expect, it } from 'vitest'
import { LIBRARY_RECORDS, PARTY_ROSTER, PREPARED_SKIRMISH } from '@/fixtures'
import { PreparedEncounterV1, type CreatureRecordV1 } from '@/schemas/library'
import {
  addCreature,
  addTemporaryParticipant,
  countCombatants,
  draftFromPrepared,
  draftToPrepared,
  duplicatePrepared,
  emptyDraft,
  missingInitiatives,
  parseInitiative,
  publicLabelBase,
  refreshSnapshot,
  removeParticipant,
  setGrouping,
  setQuantity,
  snapshotStatus,
  toggleRosterCharacter,
  updateEntry,
  updateInstance,
  type EncounterDraft,
} from './builder'

const NOW = '2026-12-22T12:00:00.000Z'
let seq = 0
const newId = () => {
  seq += 1
  return `00000000-0000-4000-8000-${seq.toString(16).padStart(12, '0')}`
}

function draftWithRaiders(): { draft: EncounterDraft; entryId: string } {
  let d = emptyDraft(newId)
  d = { ...d, name: 'Lorem skirmish' }
  d = addCreature(d, LIBRARY_RECORDS.raider, { now: NOW, newId })
  return { draft: d, entryId: d.creatures[0]!.entryId }
}

describe('participants', () => {
  it('selects a subset of the roster and adds a temporary PC without touching the roster', () => {
    const roster = structuredClone(PARTY_ROSTER)
    let d = emptyDraft(newId)
    d = toggleRosterCharacter(d, roster[0]!, newId)
    d = toggleRosterCharacter(d, roster[2]!, newId)
    d = addTemporaryParticipant(d, '  John LastName  ', newId)
    expect(d.participants.map((p) => p.displayName)).toEqual([
      'Character One',
      'Character Three',
      'John LastName',
    ])
    expect(d.participants[2]).toMatchObject({ kind: 'temporary' })
    expect(roster).toEqual(PARTY_ROSTER)

    d = toggleRosterCharacter(d, roster[0]!, newId)
    expect(d.participants.map((p) => p.displayName)).toEqual(['Character Three', 'John LastName'])
    d = removeParticipant(d, d.participants[1]!.id)
    expect(d.participants).toHaveLength(1)
  })

  it('ignores a blank temporary name', () => {
    const d = emptyDraft(newId)
    expect(addTemporaryParticipant(d, '   ', newId)).toBe(d)
  })
})

describe('creature entries', () => {
  it('defaults to a generic public label that does not reveal the creature name', () => {
    const { draft } = draftWithRaiders()
    const inst = draft.creatures[0]!.instances[0]!
    expect(inst.publicLabel).toBe('Humanoid 1')
    expect(inst.publicLabel).not.toContain('Raider')
    expect(inst.dmLabel).toBe('Placeholder Raider 1')
    expect(publicLabelBase({ ...LIBRARY_RECORDS.raider.definition, creatureType: undefined })).toBe(
      'Creature',
    )
  })

  it('three identical enemies keep distinct ids under shared and then individual initiative', () => {
    const start = draftWithRaiders()
    const { entryId } = start
    let { draft } = start
    draft = setQuantity(draft, entryId, 3, newId)
    const ids = draft.creatures[0]!.instances.map((i) => i.instanceId)
    expect(new Set(ids).size).toBe(3)
    expect(draft.creatures[0]!.instances.map((i) => i.publicLabel)).toEqual([
      'Humanoid 1',
      'Humanoid 2',
      'Humanoid 3',
    ])

    draft = setGrouping(draft, entryId, 'shared')
    draft = updateEntry(draft, entryId, { sharedInitiative: 12 })
    let r = draftToPrepared(draft, NOW)
    expect(r.ok).toBe(true)
    if (!r.ok) return
    expect(r.encounter.creatures[0]).toMatchObject({ grouping: 'shared', sharedInitiative: 12 })
    expect(missingInitiatives(r.encounter)).toEqual([])

    draft = setGrouping(draft, entryId, 'individual')
    const [a, b] = draft.creatures[0]!.instances
    draft = updateInstance(draft, entryId, a!.instanceId, { initiative: 15 })
    draft = updateInstance(draft, entryId, b!.instanceId, { initiative: 9 })
    r = draftToPrepared(draft, NOW)
    expect(r.ok).toBe(true)
    if (!r.ok) return
    expect(r.encounter.creatures[0]!.instances.map((i) => i.instanceId)).toEqual(ids)
    expect(r.encounter.creatures[0]!.instances.map((i) => i.initiative)).toEqual([15, 9, null])
    // Missing values are allowed until launch; they are reported, not blocked.
    expect(missingInitiatives(r.encounter)).toEqual([{ entryId, label: 'Placeholder Raider 3' }])
  })

  it('preserves values when toggling grouping back and forth', () => {
    const start = draftWithRaiders()
    const { entryId } = start
    let { draft } = start
    draft = setQuantity(draft, entryId, 2, newId)
    const [a, b] = draft.creatures[0]!.instances
    draft = updateInstance(draft, entryId, a!.instanceId, { initiative: 7 })
    draft = updateInstance(draft, entryId, b!.instanceId, { initiative: 7 })
    draft = setGrouping(draft, entryId, 'shared')
    expect(draft.creatures[0]!.sharedInitiative).toBe(7)

    draft = updateEntry(draft, entryId, { sharedInitiative: 11 })
    draft = setGrouping(draft, entryId, 'individual')
    expect(draft.creatures[0]!.instances.map((i) => i.initiative)).toEqual([7, 7])
    draft = setGrouping(draft, entryId, 'shared')
    expect(draft.creatures[0]!.sharedInitiative).toBe(11)
  })

  it('does not invent a shared value when instance pre-rolls disagree', () => {
    const start = draftWithRaiders()
    const { entryId } = start
    let { draft } = start
    draft = setQuantity(draft, entryId, 2, newId)
    const [a, b] = draft.creatures[0]!.instances
    draft = updateInstance(draft, entryId, a!.instanceId, { initiative: 4 })
    draft = updateInstance(draft, entryId, b!.instanceId, { initiative: 18 })
    draft = setGrouping(draft, entryId, 'shared')
    expect(draft.creatures[0]!.sharedInitiative).toBeNull()
  })

  it('shrinking keeps the first instances and collapses a group of one to individual', () => {
    const start = draftWithRaiders()
    const { entryId } = start
    let { draft } = start
    draft = setQuantity(draft, entryId, 3, newId)
    const first = draft.creatures[0]!.instances[0]!.instanceId
    draft = setGrouping(draft, entryId, 'shared')
    draft = updateEntry(draft, entryId, { sharedInitiative: 10 })
    draft = setQuantity(draft, entryId, 1, newId)
    expect(draft.creatures[0]).toMatchObject({ grouping: 'individual' })
    expect(draft.creatures[0]!.instances).toEqual([
      expect.objectContaining({ instanceId: first, initiative: 10 }),
    ])
    expect(setQuantity(draft, entryId, 999, newId).creatures[0]!.instances).toHaveLength(20)
  })

  it('supports allied creatures, hidden visibility and per-instance overrides', () => {
    let d = emptyDraft(newId)
    d = { ...d, name: 'Allies' }
    d = addCreature(d, LIBRARY_RECORDS.hound, { now: NOW, newId, allegiance: 'ally' })
    d = addCreature(d, LIBRARY_RECORDS.shade, { now: NOW, newId })
    const shade = d.creatures[1]!
    d = updateEntry(d, shade.entryId, { visibility: 'hidden' })
    d = updateInstance(d, shade.entryId, shade.instances[0]!.instanceId, {
      publicLabel: 'Lorem shape',
      startingHp: 60,
      note: '  Lorem ipsum note.  ',
    })
    const r = draftToPrepared(d, NOW)
    expect(r.ok).toBe(true)
    if (!r.ok) return
    expect(r.encounter.creatures[0]!.allegiance).toBe('ally')
    expect(r.encounter.creatures[1]!.instances[0]).toMatchObject({
      publicLabel: 'Lorem shape',
      startingHp: 60,
      note: 'Lorem ipsum note.',
    })
    expect(countCombatants(r.encounter)).toEqual({ enemies: 1, allies: 1, hidden: 1 })

    d = updateInstance(d, shade.entryId, shade.instances[0]!.instanceId, {
      startingHp: null,
      note: '',
    })
    expect(d.creatures[1]!.instances[0]).not.toHaveProperty('startingHp')
    expect(d.creatures[1]!.instances[0]).not.toHaveProperty('note')
  })
})

describe('validation', () => {
  it('requires a name and reports readable issues without throwing', () => {
    const d = emptyDraft(newId)
    const r = draftToPrepared(d, NOW)
    expect(r).toEqual({
      ok: false,
      issues: [{ path: 'name', message: 'Give the encounter a name.' }],
    })
  })

  it('rejects an out-of-range starting HP through the shared schema', () => {
    const start = draftWithRaiders()
    const { entryId } = start
    let { draft } = start
    const inst = draft.creatures[0]!.instances[0]!
    draft = updateInstance(draft, entryId, inst.instanceId, { startingHp: 0 })
    const r = draftToPrepared(draft, NOW)
    expect(r.ok).toBe(false)
    if (r.ok) return
    expect(r.issues[0]!.path).toBe('creatures[0].instances[0].startingHp')
  })

  it('parses initiative input strictly', () => {
    expect(parseInitiative('')).toEqual({ ok: true, value: null })
    expect(parseInitiative(' 14 ')).toEqual({ ok: true, value: 14 })
    expect(parseInitiative('-2')).toEqual({ ok: true, value: -2 })
    expect(parseInitiative('1.5').ok).toBe(false)
    expect(parseInitiative('abc').ok).toBe(false)
    expect(parseInitiative('101').ok).toBe(false)
  })
})

describe('snapshots', () => {
  it('library edits never change a prepared snapshot; refresh is explicit', () => {
    const { draft, entryId } = draftWithRaiders()
    const r = draftToPrepared(draft, NOW)
    if (!r.ok) throw new Error('expected ok')
    const saved = r.encounter

    const edited: CreatureRecordV1 = {
      ...LIBRARY_RECORDS.raider,
      definition: { ...LIBRARY_RECORDS.raider.definition, ac: { value: 99 } },
    }
    const records = new Map([[edited.id, edited]])
    expect(saved.creatures[0]!.snapshot.ac.value).toBe(14)
    expect(snapshotStatus(saved.creatures[0]!, records)).toBe('library_changed')

    const refreshed = refreshSnapshot(draftFromPrepared(saved), entryId, edited, NOW)
    expect(refreshed.creatures[0]!.snapshot.ac.value).toBe(99)
    expect(snapshotStatus(refreshed.creatures[0]!, records)).toBe('current')
    // The original prepared encounter is untouched.
    expect(saved.creatures[0]!.snapshot.ac.value).toBe(14)

    const deleted = new Map([[edited.id, { ...edited, deletedAt: NOW }]])
    expect(snapshotStatus(saved.creatures[0]!, deleted)).toBe('library_deleted')
  })

  it('treats a key-reordered definition as unchanged', () => {
    const def = LIBRARY_RECORDS.mage.definition
    const reordered = Object.fromEntries(Object.entries(def).reverse()) as typeof def
    const entry = PREPARED_SKIRMISH.creatures.find((c) => c.creatureId === LIBRARY_RECORDS.mage.id)!
    const records = new Map([
      [LIBRARY_RECORDS.mage.id, { ...LIBRARY_RECORDS.mage, definition: reordered }],
    ])
    expect(snapshotStatus(entry, records)).toBe('current')
  })
})

describe('duplicate', () => {
  it('copies content with fresh ids everywhere', () => {
    const copy = duplicatePrepared(PREPARED_SKIRMISH, newId, NOW)
    expect(PreparedEncounterV1.safeParse(copy).success).toBe(true)
    expect(copy.name).toBe('Fixture Skirmish (copy)')
    expect(copy.id).not.toBe(PREPARED_SKIRMISH.id)
    const oldIds = new Set([
      ...PREPARED_SKIRMISH.participants.map((p) => p.id),
      ...PREPARED_SKIRMISH.creatures.flatMap((c) => [
        c.entryId,
        ...c.instances.map((i) => i.instanceId),
      ]),
    ])
    for (const p of copy.participants) expect(oldIds.has(p.id)).toBe(false)
    for (const c of copy.creatures) {
      expect(oldIds.has(c.entryId)).toBe(false)
      for (const i of c.instances) expect(oldIds.has(i.instanceId)).toBe(false)
    }
    expect(copy.creatures.map((c) => c.sharedInitiative)).toEqual(
      PREPARED_SKIRMISH.creatures.map((c) => c.sharedInitiative),
    )
  })
})
