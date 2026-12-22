import { describe, expect, it } from 'vitest'
import { MAX_DAMAGE_COMPONENTS } from '@/schemas/damage'
import { DAMAGE_TYPES } from '@/schemas/common'
import {
  COMMON_TYPES,
  OTHER_TYPES,
  addComponent,
  describeComponents,
  draftTotal,
  emptyDraft,
  removeComponent,
  validateDraft,
  type DamageDraft,
} from './damage'

const draft = (...parts: [string, (typeof DAMAGE_TYPES)[number] | null][]): DamageDraft => ({
  components: parts.map(([amount, type], i) => ({ key: i + 1, amount, type })),
})

describe('damage cart', () => {
  it('one hit with two types is one instance with two components', () => {
    const res = validateDraft(draft(['15', 'piercing'], ['12', 'radiant']))
    expect(res).toEqual({
      ok: true,
      components: [
        { type: 'piercing', amount: 15 },
        { type: 'radiant', amount: 12 },
      ],
    })
    expect(describeComponents(res.ok ? res.components : [])).toBe('15 piercing + 12 radiant')
  })

  it.each([
    ['', 'Enter the damage amount.'],
    ['0', 'Damage must be at least 1.'],
    ['-3', 'Use a whole number.'],
    ['1.5', 'Use a whole number.'],
    ['1e3', 'Use a whole number.'],
    ['abc', 'Use a whole number.'],
    ['10000', 'At most 9999.'],
    ['99999999999999999999', 'Use a whole number.'],
  ])('rejects amount %j', (amount, message) => {
    const res = validateDraft(draft([amount, 'fire']))
    expect(res.ok).toBe(false)
    if (!res.ok) expect(res.errors[0]?.amount).toBe(message)
  })

  it('requires a damage type for every component', () => {
    const res = validateDraft(draft(['5', 'fire'], ['3', null]))
    expect(res.ok).toBe(false)
    if (!res.ok) expect(res.errors).toEqual([{ key: 2, type: 'Choose a damage type.' }])
  })

  it('bounds the component count and never removes the last component', () => {
    let d = emptyDraft('fire')
    for (let i = 0; i < 20; i++) d = addComponent(d)
    expect(d.components).toHaveLength(MAX_DAMAGE_COMPONENTS)
    const single = emptyDraft()
    expect(removeComponent(single, single.components[0]!.key)).toBe(single)
  })

  it('totals only valid integer amounts for the live preview', () => {
    expect(draftTotal(draft(['15', 'piercing'], ['12', 'radiant'], ['x', 'fire']))).toBe(27)
  })

  it('offers every official damage type exactly once', () => {
    expect([...COMMON_TYPES, ...OTHER_TYPES].sort()).toEqual([...DAMAGE_TYPES].sort())
  })
})
