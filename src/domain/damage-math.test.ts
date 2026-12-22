import { describe, expect, it } from 'vitest'
import { concentrationDc } from '../schemas/damage'
import type { CreatureDefinitionV1 } from '../schemas/creature'
import { placeholderMage, placeholderShade } from '../fixtures/creatures'
import {
  absorbDamage,
  applyModifiers,
  computeEffective,
  conSaveBonus,
  groupComponents,
  pendingDecision,
} from './damage-math'

const profile = (
  p: Partial<{ immune: boolean; resist: boolean; vuln: boolean; unknown: boolean }>,
) => ({
  immune: false,
  resist: false,
  vuln: false,
  unknown: false,
  ...p,
})

function withDefenses(defenses: Partial<CreatureDefinitionV1['defenses']>): CreatureDefinitionV1 {
  return { ...placeholderMage, defenses: { ...placeholderMage.defenses, ...defenses } }
}

describe('2024 damage modifiers', () => {
  it('11 fire: resistance 5, vulnerability 22, immunity 0, both 5 then 10', () => {
    expect(applyModifiers(11, profile({ resist: true })).effective).toBe(5)
    expect(applyModifiers(11, profile({ vuln: true })).effective).toBe(22)
    expect(applyModifiers(11, profile({ immune: true })).effective).toBe(0)
    const both = applyModifiers(11, profile({ resist: true, vuln: true }))
    expect(both).toEqual({ effective: 10, modifier: 'resistance_and_vulnerability' })
  })

  it('applies flat reduction before resistance then vulnerability (28 - 5 -> 11 -> 22)', () => {
    expect(applyModifiers(28, profile({ resist: true, vuln: true }), 5).effective).toBe(22)
  })

  it('groups same-type components before rounding and keeps mixed types independent', () => {
    const def = withDefenses({ resistances: { status: 'listed', types: ['fire'] } })
    // 3 + 3 fire grouped = 6 -> 3 (separately it would be 1 + 1 = 2)
    const r = computeEffective(def, [
      { type: 'fire', amount: 3 },
      { type: 'fire', amount: 3 },
      { type: 'piercing', amount: 15 },
    ])
    expect(r.components).toEqual([
      { type: 'fire', original: 6, effective: 3, modifier: 'resistance' },
      { type: 'piercing', original: 15, effective: 15, modifier: 'none' },
    ])
    expect(r.total).toBe(18)
  })

  it('does not stack multiple listings of the same resistance', () => {
    const def = withDefenses({ resistances: { status: 'listed', types: ['fire', 'fire'] } })
    expect(computeEffective(def, [{ type: 'fire', amount: 11 }]).total).toBe(5)
  })

  it('unknown defenses apply face value with an explicit marker and never pend', () => {
    const def = withDefenses({ resistances: { status: 'unknown' } })
    const r = computeEffective(def, [{ type: 'cold', amount: 9 }])
    expect(r.components[0]).toMatchObject({ effective: 9, modifier: 'defenses_unknown' })
    expect(pendingDecision(def, [{ type: 'cold', amount: 9 }])).toBeNull()
  })

  it('rejects a single hit whose grouped type exceeds the bound', () => {
    expect(() =>
      groupComponents([
        { type: 'fire', amount: 9999 },
        { type: 'fire', amount: 1 },
      ]),
    ).toThrow(RangeError)
  })
})

describe('conditional defenses', () => {
  it('pends radiant against the shade with normal + conditional options', () => {
    const d = pendingDecision(placeholderShade, [{ type: 'radiant', amount: 10 }])
    expect(d?.reason).toBe('conditional_defense')
    expect(d?.options.map((o) => o.id)).toEqual(['normal', 'shadow_ward'])
  })

  it('resolves non-radiant hits on the shade silently', () => {
    expect(pendingDecision(placeholderShade, [{ type: 'necrotic', amount: 10 }])).toBeNull()
  })

  it('ignores a conditional resistance that cannot change the result', () => {
    const def: CreatureDefinitionV1 = {
      ...placeholderShade,
      defenses: {
        ...placeholderShade.defenses,
        resistances: { status: 'listed', types: ['radiant'] },
      },
    }
    expect(pendingDecision(def, [{ type: 'radiant', amount: 10 }])).toBeNull()
  })
})

describe('temp HP and concentration DC', () => {
  it('absorbs with temp HP first and tracks overkill separately', () => {
    expect(absorbDamage({ current: 80, temp: 10 }, 15)).toEqual({
      current: 75,
      temp: 0,
      overkill: 0,
    })
    expect(absorbDamage({ current: 5, temp: 0 }, 12)).toEqual({ current: 0, temp: 0, overkill: 7 })
  })

  it('computes 2024 concentration DCs (14->10, 26->13, 34->17, 100->30, 0->none)', () => {
    expect(concentrationDc(14)).toBe(10)
    expect(concentrationDc(26)).toBe(13)
    expect(concentrationDc(34)).toBe(17)
    expect(concentrationDc(100)).toBe(30)
    expect(concentrationDc(0)).toBeNull()
  })

  it('uses the printed CON save, else derives it from the score', () => {
    expect(conSaveBonus(placeholderMage)).toBe(5)
    expect(conSaveBonus({ ...placeholderMage, saves: {} })).toBe(2)
  })
})
