import { describe, expect, it } from 'vitest'
import { FIXTURE_CREATURES, placeholderMage, placeholderShade } from '@/fixtures'
import type { ExportEnvelopeV1 } from '@/schemas/export'
import { DEFAULT_APP_SETTINGS } from '@/schemas/features'
import { LIBRARY_RECORDS, PARTY_ROSTER, PREPARED_SKIRMISH } from '@/fixtures'
import { parseBackupText } from './backup'
import {
  defenseAbilities,
  offenseGroups,
  triggerText,
  matchesCreatureSearch,
} from './creature-view'
import { importAttention, parseCreatureText, safeBuilderReturn, stripCodeFence } from './importing'

const json = (v: unknown) => JSON.stringify(v)

describe('creature import parsing', () => {
  it.each(Object.entries(FIXTURE_CREATURES))('accepts the %s fixture', (_name, creature) => {
    const r = parseCreatureText(json(creature))
    expect(r.ok).toBe(true)
    if (r.ok) expect(r.creature.schemaVersion).toBe(1)
  })

  it('accepts JSON wrapped in a single markdown fence', () => {
    const fenced = '```json\n' + json(placeholderMage) + '\n```'
    expect(parseCreatureText(fenced).ok).toBe(true)
    expect(stripCodeFence('```\n{"a":1}\n```')).toBe('{"a":1}')
    expect(stripCodeFence('{"a":1}')).toBe('{"a":1}')
  })

  it('rejects empty, malformed, wrong-version and invalid documents with readable errors', () => {
    expect(parseCreatureText('  ')).toEqual({
      ok: false,
      errors: [{ path: '', message: 'Paste or upload creature JSON first.' }],
    })
    const malformed = parseCreatureText('{ "name": ')
    expect(malformed.ok).toBe(false)
    if (!malformed.ok) expect(malformed.errors[0]!.message).toMatch(/Not valid JSON/)

    const v2 = parseCreatureText(json({ ...placeholderMage, schemaVersion: 2 }))
    expect(v2.ok).toBe(false)
    if (!v2.ok) expect(v2.errors[0]!.path).toBe('schemaVersion')

    const badNumber = parseCreatureText(json({ ...placeholderMage, hp: { average: -5 } }))
    expect(badNumber.ok).toBe(false)
    if (!badNumber.ok) expect(badNumber.errors.some((e) => e.path === 'hp.average')).toBe(true)

    const badRef = parseCreatureText(
      json({
        ...placeholderMage,
        abilities: placeholderMage.abilities.map((a) =>
          a.id === 'flame_burst' ? { ...a, cost: { resourceId: 'nope', amount: 1 } } : a,
        ),
      }),
    )
    expect(badRef.ok).toBe(false)
    if (!badRef.ok) expect(badRef.errors[0]!.message).toContain('Unknown resource id "nope"')

    const injected = parseCreatureText(json({ ...placeholderMage, script: 'alert(1)' }))
    expect(injected.ok).toBe(false)
    if (!injected.ok) expect(injected.errors[0]!.message).toContain('"script"')

    expect(parseCreatureText('[1,2]').ok).toBe(false)
  })

  it('summarizes manual/conditional items without blocking', () => {
    const items = importAttention(placeholderShade)
    expect(items.map((i) => i.kind)).toEqual(['flag', 'manual', 'conditional_defense'])
    const unknown = importAttention({
      ...placeholderMage,
      defenses: { ...placeholderMage.defenses, resistances: { status: 'unknown' } },
    })
    expect(unknown.some((i) => i.kind === 'unknown_defense')).toBe(true)
  })

  it('only allows builder routes as a post-import return target', () => {
    expect(safeBuilderReturn('/encounters/new')).toBe('/encounters/new')
    expect(safeBuilderReturn('/encounters/00000000-0000-4000-8000-000000000001/edit')).toBeTruthy()
    expect(safeBuilderReturn('https://example.com')).toBeNull()
    expect(safeBuilderReturn('//evil.example/encounters/new')).toBeNull()
    expect(safeBuilderReturn('/library')).toBeNull()
    expect(safeBuilderReturn(undefined)).toBeNull()
  })
})

describe('creature inspection view models', () => {
  it('groups offense by tactical use, lists multi-tag abilities in each group, keeps reference-only out', () => {
    const groups = offenseGroups(FIXTURE_CREATURES.placeholderColossus)
    const byGroup = Object.fromEntries(groups.map((g) => [g.group, g.abilities.map((a) => a.id)]))
    expect(byGroup.clustered_area).toContain('breath_wave')
    expect(byGroup.battlefield_control).toContain('breath_wave')
    const raider = offenseGroups(FIXTURE_CREATURES.placeholderRaider).flatMap((g) => g.abilities)
    expect(raider.map((a) => a.id)).not.toContain('lorem_footwork')
  })

  it('lists defense-view abilities and readable trigger text', () => {
    expect(defenseAbilities(placeholderMage).map((a) => a.id)).toEqual([
      'warding_veil',
      'counter_flicker',
    ])
    const t = FIXTURE_CREATURES.placeholderColossus.triggers[0]!
    expect(triggerText(t, FIXTURE_CREATURES.placeholderColossus)).toBe(
      'Start of its turn: Prompt recharge roll for Breath Wave',
    )
  })

  it('searches by name, type and tactical group', () => {
    expect(matchesCreatureSearch(placeholderMage, 'mage')).toBe(true)
    expect(matchesCreatureSearch(placeholderMage, 'humanoid clustered')).toBe(true)
    expect(matchesCreatureSearch(placeholderMage, 'undead')).toBe(false)
    expect(matchesCreatureSearch(placeholderMage, '')).toBe(true)
  })
})

describe('backup parsing', () => {
  const envelope: ExportEnvelopeV1 = {
    format: 'rollinit-export',
    schemaVersion: 1,
    exportedAt: '2026-12-22T12:00:00.000Z',
    settings: DEFAULT_APP_SETTINGS,
    creatures: Object.values(LIBRARY_RECORDS),
    party: PARTY_ROSTER,
    preparedEncounters: [PREPARED_SKIRMISH],
  }

  it('accepts a valid export', () => {
    expect(parseBackupText(json(envelope)).ok).toBe(true)
  })

  it('rejects other files, wrong versions and smuggled fields', () => {
    expect(parseBackupText('nope')).toMatchObject({ ok: false })
    expect(parseBackupText(json({ hello: 1 }))).toMatchObject({
      ok: false,
      errors: [{ path: 'format' }],
    })
    expect(parseBackupText(json({ ...envelope, schemaVersion: 2 }))).toMatchObject({
      ok: false,
      errors: [{ path: 'schemaVersion' }],
    })
    const withSecret = parseBackupText(json({ ...envelope, serviceRoleKey: 'x' }))
    expect(withSecret.ok).toBe(false)
  })
})
