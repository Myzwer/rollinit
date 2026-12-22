import { describe, expect, it } from 'vitest'
import { sha256Hex } from '../_lib/canonical'
import { hashJoinCode, processJoinClaim, processJoinLookup, type JoinStore } from './_join'

const USER = '00000000-0000-4000-8000-0000000000cc'
const ENC = '00000000-0000-4000-8000-000100000001'
const SEAT = '00000000-0000-4000-8000-000200000001'

function store(over: Partial<JoinStore> = {}) {
  const calls: unknown[][] = []
  const s: JoinStore = {
    lookupLobby: async (...args) => {
      calls.push(['lookup', ...args])
      return {
        ok: true,
        encounterId: ENC,
        name: 'Lorem Encounter',
        status: 'lobby',
        seats: [{ participantId: SEAT, displayName: 'John LastName', claimed: false }],
      }
    },
    claimSeat: async (...args) => {
      calls.push(['claim', ...args])
      return { ok: true, encounterId: ENC, participantId: SEAT }
    },
    ...over,
  }
  return { s, calls }
}

describe('join lookup', () => {
  it('sends only the code hash and returns names-only lobby metadata', async () => {
    const { s, calls } = store()
    const res = await processJoinLookup(s, USER, { code: 'JOINCODE1234' })
    expect(res).toMatchObject({
      ok: true,
      result: { encounterId: ENC, seats: [{ claimed: false }] },
    })
    expect(calls).toEqual([['lookup', USER, sha256Hex('JOINCODE1234')]])
    expect(JSON.stringify(calls)).not.toContain('JOINCODE1234')
  })

  it('gives one generic failure for malformed, wrong and expired codes', async () => {
    const { s } = store({ lookupLobby: async () => ({ ok: false, code: 'invite_invalid' }) })
    const wrong = await processJoinLookup(s, USER, { code: 'WRONGCODE99' })
    const malformed = await processJoinLookup(s, USER, { code: 'x!' })
    expect(wrong).toEqual(malformed)
    expect(wrong).toMatchObject({ ok: false, error: { code: 'invite_invalid' } })
  })

  it('surfaces rate limiting and requires a verified session', async () => {
    const { s } = store({ lookupLobby: async () => ({ ok: false, code: 'rate_limited' }) })
    expect(await processJoinLookup(s, USER, { code: 'JOINCODE1234' })).toMatchObject({
      ok: false,
      error: { code: 'rate_limited' },
    })
    expect(await processJoinLookup(s, null, { code: 'JOINCODE1234' })).toMatchObject({
      ok: false,
      error: { code: 'unauthenticated' },
    })
  })

  it('never passes through unexpected database codes', async () => {
    const { s } = store({ lookupLobby: async () => ({ ok: false, code: 'forbidden' }) })
    expect(await processJoinLookup(s, USER, { code: 'JOINCODE1234' })).toMatchObject({
      error: { code: 'invite_invalid' },
    })
  })
})

describe('join claim', () => {
  it('resolves the encounter from the code on the server, then claims', async () => {
    const { s, calls } = store()
    const res = await processJoinClaim(s, USER, { code: 'JOINCODE1234', participantId: SEAT })
    expect(res).toEqual({ ok: true, result: { encounterId: ENC, participantId: SEAT } })
    expect(calls).toEqual([
      ['lookup', USER, hashJoinCode('JOINCODE1234')],
      ['claim', USER, ENC, hashJoinCode('JOINCODE1234'), SEAT],
    ])
  })

  it('refuses a client-supplied encounter id and does not claim on a bad code', async () => {
    const { s, calls } = store({ lookupLobby: async () => ({ ok: false, code: 'invite_invalid' }) })
    expect(
      await processJoinClaim(s, USER, {
        code: 'JOINCODE1234',
        participantId: SEAT,
        encounterId: ENC,
      }),
    ).toMatchObject({ ok: false, error: { code: 'invite_invalid' } })
    expect(
      await processJoinClaim(s, USER, { code: 'JOINCODE1234', participantId: SEAT }),
    ).toMatchObject({
      ok: false,
      error: { code: 'invite_invalid' },
    })
    expect(calls.filter((c) => c[0] === 'claim')).toEqual([])
  })

  it('reports a taken seat', async () => {
    const { s } = store({ claimSeat: async () => ({ ok: false, code: 'seat_taken' }) })
    expect(
      await processJoinClaim(s, USER, { code: 'JOINCODE1234', participantId: SEAT }),
    ).toMatchObject({
      ok: false,
      error: { code: 'seat_taken' },
    })
  })
})
