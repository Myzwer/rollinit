import { describe, expect, it } from 'vitest'
import { intel as fixtureIntel } from '@/fixtures'
import { playerMessage } from './messages'
import { draftFromIntel, textPatch, triStatePatch, typeGuessPatch } from './intel'

const intel = fixtureIntel[0]!

describe('intel patches', () => {
  it('unchanged text produces no write; cleared text clears the field', () => {
    expect(textPatch(intel, 'suspectedAc', ' 20? ')).toBeNull()
    expect(textPatch(intel, 'suspectedAc', '')).toEqual({ suspectedAc: null })
    expect(textPatch(intel, 'guessedHp', 'about 40')).toEqual({ guessedHp: 'about 40' })
    expect(textPatch(undefined, 'suspectedRange', '')).toBeNull()
  })

  it('type guesses send the whole map so other guesses are preserved', () => {
    expect(typeGuessPatch(intel, 'cold', 'resistant')).toEqual({
      damageTypeGuesses: { fire: 'vulnerable', radiant: 'immune', cold: 'resistant' },
    })
    expect(typeGuessPatch(intel, 'fire', 'unknown')).toEqual({
      damageTypeGuesses: { radiant: 'immune' },
    })
    expect(typeGuessPatch(intel, 'fire', 'vulnerable')).toBeNull()
  })

  it('wrong guesses stay as the players wrote them', () => {
    const d = draftFromIntel(intel)
    expect(d).toMatchObject({ suspectedAc: '20?', guessedHp: '100', believedBloodied: 'yes' })
    expect(triStatePatch(intel, 'believedBloodied', 'yes')).toBeNull()
    expect(triStatePatch(intel, 'believedReactionUsed', 'yes')).toEqual({
      believedReactionUsed: 'yes',
    })
  })

  it('oversized text is refused before it is sent', () => {
    expect(textPatch(intel, 'suspectedAc', 'x'.repeat(121))).toBeNull()
  })
})

describe('player messages', () => {
  it('a hidden, removed or nonexistent target reads the same neutral way', () => {
    expect(playerMessage({ code: 'target_not_found' })).toBe('That target is not available.')
  })
})
