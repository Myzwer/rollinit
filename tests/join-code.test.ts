import { describe, expect, it } from 'vitest'
import { hashJoinCode } from '../api/join/_join'
import {
  JOIN_CODE_ALPHABET,
  JOIN_CODE_LENGTH,
  JoinCode,
  formatJoinCode,
  generateJoinCode,
  normalizeJoinCode,
} from '../src/schemas/join-code'

describe('join codes', () => {
  it('generates fixed-length codes from the unambiguous alphabet', () => {
    for (let i = 0; i < 200; i++) {
      const code = generateJoinCode()
      expect(code).toHaveLength(JOIN_CODE_LENGTH)
      for (const ch of code) expect(JOIN_CODE_ALPHABET).toContain(ch)
      expect(JoinCode.parse(code)).toBe(code)
    }
  })

  it('rejects biased bytes instead of folding them into the alphabet', () => {
    // 240..255 are outside the largest multiple of 30 and must be skipped.
    let call = 0
    const code = generateJoinCode((b) => {
      b.fill(call++ === 0 ? 255 : 0)
      return b
    })
    expect(code).toBe(JOIN_CODE_ALPHABET[0]!.repeat(JOIN_CODE_LENGTH))
  })

  it('formats for display and normalizes any typed variant to the same code', () => {
    expect(formatJoinCode('ABCDEFGHJKMN')).toBe('ABCD-EFGH-JKMN')
    for (const typed of ['abcd-efgh-jkmn', ' ABCD EFGH JKMN ', 'AbCdEfGhJkMn', 'ABCD--EFGH-JKMN']) {
      expect(normalizeJoinCode(typed)).toBe('ABCDEFGHJKMN')
    }
  })

  it('hashes identically for creation, lookup and claim regardless of formatting', () => {
    const created = hashJoinCode('ABCDEFGHJKMN')
    expect(hashJoinCode('abcd-efgh-jkmn')).toBe(created)
    expect(hashJoinCode(' ABCD EFGH JKMN')).toBe(created)
    expect(created).toMatch(/^[0-9a-f]{64}$/)
    expect(hashJoinCode('ABCDEFGHJKMP')).not.toBe(created)
  })
})
