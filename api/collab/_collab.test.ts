import { describe, expect, it } from 'vitest'
import {
  FIXTURE_PROJECTIONS,
  FIXTURE_STATES,
  PUBLIC_IDS,
  intel as fixtureIntel,
} from '../../src/fixtures'
import { payloadHash } from '../_lib/canonical'
import type { AuthVerifier } from '../_lib/ports'
import {
  fromRpc,
  mergeIntel,
  processCollabCommand,
  upcomingTurnRound,
  type CollabRpc,
  type CollabStore,
} from './_collab'
import { createCollabHandler } from './_handler'

const ENC = FIXTURE_STATES.skirmishRound2.encounterId
const [PC1, PC2, PC3] = FIXTURE_STATES.skirmishRound2.participants.map((p) => p.id) as [
  string,
  string,
  string,
]
const USER = '00000000-0000-4000-8000-0000000000bb'
const CMD = '00000000-0000-4000-8000-00000000c001'

function fakeStore(over: Partial<CollabStore> = {}) {
  const calls: { name: CollabRpc; args: unknown[] }[] = []
  const store: CollabStore = {
    publicProjection: async () => FIXTURE_PROJECTIONS.skirmishRound2.public,
    intelRow: async () => null,
    rpc: async (name, args) => {
      calls.push({ name, args })
      return { ok: true, status: 'applied', version: 31, result: { eventId: 'x' } }
    },
    ...over,
  }
  return { store, calls }
}

const envelope = (command: unknown) => ({ commandId: CMD, encounterId: ENC, command })

describe('collaboration row commands', () => {
  it('requires a verified identity and a valid envelope', async () => {
    const { store, calls } = fakeStore()
    expect(
      await processCollabCommand(store, null, envelope({ kind: 'notes.save', text: 'x' })),
    ).toMatchObject({ ok: false, error: { code: 'unauthenticated' } })
    expect(await processCollabCommand(store, USER, { nope: true })).toMatchObject({
      ok: false,
      error: { code: 'invalid_command' },
    })
    expect(
      await processCollabCommand(store, USER, envelope({ kind: 'mystery.kind' })),
    ).toMatchObject({ ok: false, error: { code: 'unknown_command' } })
    expect(calls).toEqual([])
  })

  it('refuses mechanical and DM commands on the collaboration path', async () => {
    const { store, calls } = fakeStore()
    for (const command of [
      {
        kind: 'damage.submit',
        targetPublicId: PUBLIC_IDS.raider1,
        components: [{ type: 'fire', amount: 3 }],
      },
      { kind: 'seat.release', participantId: PC1 },
      { kind: 'encounter.keep', keep: true },
    ]) {
      expect(await processCollabCommand(store, USER, envelope(command))).toMatchObject({
        ok: false,
        error: { code: 'unsupported' },
      })
    }
    expect(calls).toEqual([])
  })

  it('passes the verified user and the canonical payload hash, never a client actor', async () => {
    const { store, calls } = fakeStore()
    const command = {
      kind: 'nickname.set',
      creaturePublicId: PUBLIC_IDS.raider1,
      nickname: 'Lorem',
    }
    const res = await processCollabCommand(store, USER, envelope(command))
    expect(res).toMatchObject({ ok: true, result: { status: 'applied', data: { eventId: 'x' } } })
    expect(calls).toEqual([
      {
        name: 'collab_set_nickname',
        args: [USER, ENC, CMD, payloadHash(command), PUBLIC_IDS.raider1, 'Lorem'],
      },
    ])
  })

  it('rejects an actor or attribution smuggled into the command', async () => {
    const { store, calls } = fakeStore()
    const res = await processCollabCommand(
      store,
      USER,
      envelope({
        kind: 'journal.add',
        creaturePublicId: PUBLIC_IDS.mage,
        text: 'x',
        participantId: PC2,
      }),
    )
    expect(res).toMatchObject({ ok: false, error: { code: 'invalid_command' } })
    expect(calls).toEqual([])
  })

  it('merges an intel patch onto the stored document with the client revision', async () => {
    const stored = fixtureIntel[0]!
    const { store, calls } = fakeStore({
      intelRow: async () => ({
        data: {
          suspectedAc: stored.suspectedAc,
          guessedHp: stored.guessedHp,
          believedBloodied: stored.believedBloodied,
          believedReactionUsed: stored.believedReactionUsed,
          damageTypeGuesses: stored.damageTypeGuesses,
        },
        rev: 2,
      }),
    })
    await processCollabCommand(
      store,
      USER,
      envelope({
        kind: 'intel.update',
        creaturePublicId: PUBLIC_IDS.mage,
        expectedRev: 2,
        patch: { suspectedAc: null, guessedHp: 'about 40' },
      }),
    )
    expect(calls[0]?.name).toBe('collab_update_intel')
    expect(calls[0]?.args.slice(4)).toEqual([
      PUBLIC_IDS.mage,
      2,
      {
        guessedHp: 'about 40',
        believedBloodied: 'yes',
        believedReactionUsed: 'no',
        damageTypeGuesses: { fire: 'vulnerable', radiant: 'immune' },
      },
    ])
  })

  it('computes the suggestion target round on the server', async () => {
    const { store, calls } = fakeStore()
    await processCollabCommand(
      store,
      USER,
      envelope({ kind: 'suggestion.upsert', recipientParticipantId: PC2, text: 'Lorem' }),
    )
    expect(calls[0]?.args[5]).toBe(2)
  })

  it('maps RPC failures to safe errors and hides internals', async () => {
    expect(fromRpc({ ok: false, code: 'target_not_found' }, CMD)).toEqual({
      ok: false,
      error: expect.objectContaining({ code: 'target_not_found', message: 'Target not found.' }),
    })
    expect(fromRpc({ ok: false, code: 'something_else' }, CMD)).toMatchObject({
      ok: false,
      error: { code: 'internal' },
    })
    expect(fromRpc({ ok: true, status: 'duplicate', version: 7, result: {} }, CMD)).toEqual({
      ok: true,
      result: { status: 'duplicate', commandId: CMD, encounterVersion: 7 },
    })
    const { store } = fakeStore({
      rpc: async () => {
        throw new Error('connection string postgres://secret@host')
      },
    })
    const res = await processCollabCommand(store, USER, envelope({ kind: 'notes.save', text: 'x' }))
    expect(JSON.stringify(res)).not.toMatch(/secret|postgres/)
    expect(res).toMatchObject({ ok: false, error: { code: 'internal' } })
  })
})

describe('mergeIntel', () => {
  it('starts from an empty document and drops unknown stored keys', () => {
    expect(mergeIntel({ evil: 1 }, { guessedHp: '10' })).toEqual({
      believedBloodied: 'unknown',
      believedReactionUsed: 'unknown',
      damageTypeGuesses: {},
      guessedHp: '10',
    })
  })
})

describe('upcomingTurnRound', () => {
  const pub = FIXTURE_PROJECTIONS.skirmishRound2.public // round 2, Character One acting

  it('is this round when the recipient acts later, next round when they acted or are acting', () => {
    expect(upcomingTurnRound(pub, PC2)).toBe(2)
    expect(upcomingTurnRound(pub, PC3)).toBe(2)
    expect(upcomingTurnRound(pub, PC1)).toBe(3)
    const later = {
      ...pub,
      turn: { ...pub.turn!, current: { kind: 'participant' as const, participantId: PC3 } },
    }
    expect(upcomingTurnRound(later, PC2)).toBe(3)
  })
})

describe('collab HTTP handler', () => {
  const auth = (userId: string | null): AuthVerifier => ({
    verify: async () => (userId ? { userId, isAnonymous: true } : null),
  })
  const post = (body: unknown) =>
    new Request('http://x/api/collab/command', { method: 'POST', body: JSON.stringify(body) })

  it('rejects unauthenticated requests and non-POST methods', async () => {
    const { store } = fakeStore()
    const handler = createCollabHandler(store, auth(null))
    expect((await handler(post(envelope({ kind: 'notes.save', text: 'x' })))).status).toBe(401)
    const authed = createCollabHandler(store, auth(USER))
    expect((await authed(new Request('http://x', { method: 'GET' }))).status).toBe(400)
  })

  it('returns the command response for an authorized write', async () => {
    const { store } = fakeStore()
    const res = await createCollabHandler(
      store,
      auth(USER),
    )(post(envelope({ kind: 'notes.save', text: 'x' })))
    expect(res.status).toBe(200)
    expect(await res.json()).toMatchObject({ ok: true, result: { status: 'applied' } })
  })
})
