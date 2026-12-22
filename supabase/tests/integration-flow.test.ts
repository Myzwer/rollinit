import { randomUUID } from 'node:crypto'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { buildServices, type Services } from '../../api/_server/runtime'
import type { AuthVerifier, VerifiedIdentity } from '../../api/_lib/ports'
import {
  placeholderColossus,
  placeholderMage,
  placeholderRaider,
  placeholderShade,
} from '../../src/fixtures/creatures'
import type { Command } from '../../src/schemas/commands'
import type { DmSnapshot, PlayerSnapshot } from '../../src/schemas/contracts'
import type { CreatureDefinitionV1 } from '../../src/schemas/creature'
import { formatJoinCode } from '../../src/schemas/join-code'
import type { CreatureRecordV1, PreparedEncounterV1 } from '../../src/schemas/library'
import type { LiveStateV1 } from '../../src/schemas/live-state'
import { makeOwner, startTestDb, type TestDb } from './support/harness'
import { PgServiceDb } from './support/pg-service-db'

/**
 * Phase 2A end-to-end flow through the REAL endpoint handlers (the same `buildServices` the
 * Vercel routes use), the real engine and the real SQL commit functions on embedded PostgreSQL.
 * Only the token verification is replaced by a token map; everything after it is production
 * code. Each player assertion inspects the actual HTTP response text for hidden data.
 */

type Handler = (request: Request) => Promise<Response>
type Json = Record<string, unknown> & { ok?: boolean }

let db: TestDb
let services: Services
const tokens = new Map<string, VerifiedIdentity>()
const auth: AuthVerifier = {
  async verify(request) {
    const header = request.headers.get('authorization') ?? ''
    return header.startsWith('Bearer ') ? (tokens.get(header.slice(7)) ?? null) : null
  },
}

beforeAll(async () => {
  db = await startTestDb()
  const owner = await makeOwner(db)
  tokens.set('owner', { userId: owner, isAnonymous: false })
  for (const name of ['p1', 'p2', 'p3', 'stranger']) {
    tokens.set(name, { userId: await db.newUser({ anonymous: true }), isAnonymous: true })
  }
  services = buildServices(new PgServiceDb(db), auth)
})
afterAll(async () => {
  await db?.stop()
})

async function call(handler: Handler, token: string | null, body: unknown) {
  const response = await handler(
    new Request('http://rollinit.test/api', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        ...(token ? { authorization: `Bearer ${token}` } : {}),
      },
      body: JSON.stringify(body),
    }),
  )
  const text = await response.text()
  return { status: response.status, text, body: JSON.parse(text) as Json }
}

const library = (op: Record<string, unknown>) => call(services.library, 'owner', op)
const manage = (op: Record<string, unknown>, token = 'owner') => call(services.manage, token, op)

function send(token: string, encounterId: string, command: Command, commandId = randomUUID()) {
  return call(services.command, token, { commandId, encounterId, command })
}

async function ok(promise: ReturnType<typeof call>) {
  const res = await promise
  if (res.body.ok !== true) throw new Error(`Expected ok, got ${res.text}`)
  return res.body as {
    ok: true
    result?: { status: string; data?: Record<string, unknown> }
  } & Json
}

async function dmSnap(encounterId: string): Promise<DmSnapshot> {
  const res = await call(services.snapshot, 'owner', { encounterId })
  if (res.body.ok !== true) throw new Error(res.text)
  return res.body.value as DmSnapshot
}

async function playerSnap(token: string, encounterId: string) {
  const res = await call(services.snapshot, token, { encounterId })
  if (res.body.ok !== true) throw new Error(res.text)
  return { snap: res.body.value as PlayerSnapshot, text: res.text }
}

async function importCreature(definition: CreatureDefinitionV1): Promise<CreatureRecordV1> {
  const res = await library({ op: 'creatures.import', source: JSON.stringify(definition) })
  if (res.body.ok !== true) throw new Error(res.text)
  return res.body.value as CreatureRecordV1
}

const slotOf = (s: LiveStateV1, pred: (slot: LiveStateV1['slots'][number]) => boolean) =>
  s.slots.find(pred)!
const turnId = (s: LiveStateV1) => s.turn!.occurrenceId

/** DM Next Turn the way the console does it: a second press continues past a reminder. */
async function dmAdvance(encounterId: string) {
  const s = (await dmSnap(encounterId)).state
  const first = await ok(
    send('owner', encounterId, { kind: 'turn.advance', expectedTurnOccurrenceId: turnId(s) }),
  )
  if (first.result?.data?.reminderPromptId) {
    await ok(
      send('owner', encounterId, { kind: 'turn.advance', expectedTurnOccurrenceId: turnId(s) }),
    )
  }
  return (await dmSnap(encounterId)).state
}

function instance(label: string, initiative: number | null, extra: Record<string, unknown> = {}) {
  return {
    instanceId: randomUUID(),
    publicLabel: label,
    dmLabel: `DM ${label}`,
    initiative,
    ...extra,
  }
}

// ---------------------------------------------------------------------------------------------

describe('prep -> lobby -> combat -> recap through the real API and database', () => {
  const SECRET_NOTE = 'Lorem secret DM note'
  let encounterId = ''
  let joinCode = ''
  let startRequestId = ''
  let mage: CreatureRecordV1
  let raider: CreatureRecordV1
  let shade: CreatureRecordV1
  let preparedId = ''
  const seat: Record<'p1' | 'p2' | 'p3', string> = { p1: '', p2: '', p3: '' }
  let mageHitEntryId = ''

  it('imports creatures (external JSON) and prepares an encounter', async () => {
    mage = await importCreature(placeholderMage)
    // An explicitly defined flat reduction survives the external import pipeline.
    raider = await importCreature({
      ...placeholderRaider,
      defenses: {
        ...placeholderRaider.defenses,
        flatReductions: [
          { id: 'lorem_plating', text: 'Lorem plating.', amount: 2, damageTypes: ['slashing'] },
        ],
      },
    })
    shade = await importCreature(placeholderShade)

    const invalid = await library({ op: 'creatures.import', source: '{"name": 1}' })
    expect(invalid.body.ok).toBe(false)

    const party = await Promise.all(
      ['John LastName', 'Jane LastName'].map(async (characterName) => {
        const res = await library({ op: 'party.save', characterName })
        return (res.body.value as { id: string }).id
      }),
    )
    const now = new Date().toISOString()
    const prepared: PreparedEncounterV1 = {
      schemaVersion: 1,
      id: randomUUID(),
      name: 'Lorem Ambush',
      participants: [
        {
          kind: 'roster',
          id: randomUUID(),
          partyCharacterId: party[0]!,
          displayName: 'John LastName',
        },
        {
          kind: 'roster',
          id: randomUUID(),
          partyCharacterId: party[1]!,
          displayName: 'Jane LastName',
        },
        { kind: 'temporary', id: randomUUID(), displayName: 'Guest LastName' },
      ],
      creatures: [
        {
          entryId: randomUUID(),
          creatureId: mage.id,
          snapshot: mage.definition,
          snapshotTakenAt: now,
          allegiance: 'enemy',
          visibility: 'visible',
          grouping: 'individual',
          sharedInitiative: null,
          instances: [instance('Caster 1', 16)],
        },
        {
          entryId: randomUUID(),
          creatureId: raider.id,
          snapshot: raider.definition,
          snapshotTakenAt: now,
          allegiance: 'enemy',
          visibility: 'visible',
          grouping: 'shared',
          sharedInitiative: 12,
          instances: [instance('Raider 1', null), instance('Raider 2', null)],
        },
        {
          entryId: randomUUID(),
          creatureId: shade.id,
          snapshot: shade.definition,
          snapshotTakenAt: now,
          allegiance: 'enemy',
          visibility: 'hidden',
          grouping: 'individual',
          sharedInitiative: null,
          instances: [instance('Shape 1', 11, { note: SECRET_NOTE })],
        },
      ],
      createdAt: now,
      updatedAt: now,
    }
    await ok(library({ op: 'prepared.save', encounter: prepared }))
    preparedId = prepared.id
  })

  it('starts the lobby idempotently and only the owner can', async () => {
    startRequestId = randomUUID()
    const start = { op: 'start', requestId: startRequestId, preparedEncounterId: preparedId }
    const forbidden = await manage(start, 'p1')
    expect(forbidden.body.ok).toBe(false)
    const unauth = await call(services.manage, null, start)
    expect(unauth.body).toMatchObject({ ok: false, error: { code: 'unauthenticated' } })

    const first = await manage(start)
    expect(first.body.ok).toBe(true)
    const value = first.body.value as { encounterId: string; joinCode: string }
    encounterId = value.encounterId
    joinCode = value.joinCode
    expect(encounterId).toBe(startRequestId)
    expect(joinCode).toMatch(/^[A-Z0-9]{12}$/)

    const retry = await manage(start)
    expect(retry.body.value).toEqual({ encounterId, joinCode: null })
    const { count } = (
      await db.admin.query('select count(*)::int as count from public.encounters where id = $1', [
        encounterId,
      ])
    ).rows[0] as { count: number }
    expect(count).toBe(1)

    const s = (await dmSnap(encounterId)).state
    expect(s.status).toBe('lobby')
    expect(s.participants).toHaveLength(3)
    expect(s.creatures).toHaveLength(4)
  })

  it('players look up and claim seats with a formatted, lower-case code', async () => {
    const typed = formatJoinCode(joinCode).toLowerCase()
    const lookup = await call(services.joinLookup, 'p1', { code: typed })
    expect(lookup.body.ok).toBe(true)
    const s = (await dmSnap(encounterId)).state
    for (const c of s.creatures) expect(lookup.text).not.toContain(c.publicId)
    expect(lookup.text).not.toContain(SECRET_NOTE)

    seat.p1 = s.participants[0]!.id
    seat.p2 = s.participants[1]!.id
    seat.p3 = s.participants[2]!.id
    await ok(call(services.joinClaim, 'p1', { code: typed, participantId: seat.p1 }))
    await ok(call(services.joinClaim, 'p2', { code: joinCode, participantId: seat.p2 }))
    const taken = await call(services.joinClaim, 'stranger', {
      code: joinCode,
      participantId: seat.p1,
    })
    expect(taken.body).toMatchObject({ ok: false, error: { code: 'seat_taken' } })
  })

  it('replacing the join code keeps seats and invalidates the old code', async () => {
    const replaced = await manage({ op: 'replace_join_code', encounterId })
    const next = (replaced.body.value as { joinCode: string }).joinCode
    expect(next).not.toBe(joinCode)
    const old = await call(services.joinLookup, 'p3', { code: joinCode })
    expect(old.body).toMatchObject({ ok: false, error: { code: 'invite_invalid' } })
    await ok(call(services.joinClaim, 'p3', { code: next, participantId: seat.p3 }))
    joinCode = next
    // Existing seats still read their snapshot.
    await playerSnap('p1', encounterId)
  })

  it('collects initiative from players, a DM-added temporary PC and the DM', async () => {
    await ok(send('p1', encounterId, { kind: 'initiative.submit', initiative: 18 }))
    await ok(send('p2', encounterId, { kind: 'initiative.submit', initiative: 8 }))
    await ok(send('p3', encounterId, { kind: 'initiative.submit', initiative: 5 }))
    await ok(
      send('owner', encounterId, {
        kind: 'participant.add_temporary',
        displayName: 'Temp LastName',
      }),
    )
    const s = (await dmSnap(encounterId)).state
    const temp = s.participants.find((p) => p.displayName === 'Temp LastName')!
    // The temporary participant got a row and a seat projection inside the same commit.
    const rows = await db.admin.query(
      'select id from public.encounter_participants where encounter_id = $1',
      [encounterId],
    )
    expect(rows.rows.map((r: { id: string }) => r.id)).toContain(temp.id)
    const tempSlot = slotOf(s, (x) => x.kind === 'participant' && x.participantId === temp.id)
    await ok(
      send('owner', encounterId, { kind: 'initiative.set', slotId: tempSlot.id, initiative: 3 }),
    )

    const { text } = await playerSnap('p1', encounterId)
    const hidden = s.creatures.find((c) => c.visibility === 'hidden')!
    expect(text).not.toContain(hidden.publicId)
    expect(text).not.toContain(SECRET_NOTE)
    expect(text).not.toContain('"definitions"')
    expect(text).not.toContain('warding_veil')
  })

  it('begins combat with the shared raider group as one slot', async () => {
    await ok(send('owner', encounterId, { kind: 'combat.begin' }))
    const s = (await dmSnap(encounterId)).state
    expect(s.status).toBe('active')
    const raiders = s.creatures.filter(
      (c) =>
        c.definitionKey === s.creatures.find((x) => x.dmLabel === 'DM Raider 1')!.definitionKey,
    )
    const raiderSlots = new Set(
      raiders.map(
        (c) => s.slots.find((x) => x.kind === 'creatures' && x.creatureIds.includes(c.id))!.id,
      ),
    )
    expect(raiderSlots.size).toBe(1)
    expect(s.turn!.slotId).toBe(
      slotOf(s, (x) => x.kind === 'participant' && x.participantId === seat.p1).id,
    )
  })

  it('applies mixed damage once, raises and resolves a concentration check', async () => {
    let s = (await dmSnap(encounterId)).state
    const mageC = s.creatures.find((c) => c.dmLabel === 'DM Caster 1')!
    await ok(
      send('owner', encounterId, {
        kind: 'concentration.set',
        creatureId: mageC.id,
        action: { kind: 'start', abilityId: 'warding_veil', label: 'Warding Veil' },
      }),
    )
    const commandId = randomUUID()
    const hit: Command = {
      kind: 'damage.submit',
      targetPublicId: mageC.publicId,
      components: [
        { type: 'fire', amount: 8 },
        { type: 'slashing', amount: 3 },
      ],
    }
    const first = await ok(send('p1', encounterId, hit, commandId))
    expect(first.result!.status).toBe('applied')
    const dup = await ok(send('p1', encounterId, hit, commandId))
    expect(dup.result!.status).toBe('duplicate')
    const reused = await send(
      'p1',
      encounterId,
      { ...hit, components: [{ type: 'fire', amount: 1 }] },
      commandId,
    )
    expect(reused.body).toMatchObject({ ok: false, error: { code: 'command_id_reused' } })

    s = (await dmSnap(encounterId)).state
    const after = s.creatures.find((c) => c.id === mageC.id)!
    // Fire is resisted (8 -> 4), slashing applies (3): 7 total, applied exactly once.
    expect(mageC.hp.current - after.hp.current).toBe(7)
    const entry = s.ledger.find((e) => e.kind === 'damage' && e.targetId === mageC.id)!
    mageHitEntryId = entry.id
    const check = s.prompts.find((p) => p.kind === 'concentration_check' && p.status === 'open')!
    expect(check).toBeTruthy()
    await ok(
      send('owner', encounterId, {
        kind: 'prompt.resolve',
        promptId: check.id,
        resolution: { outcome: 'maintained' },
      }),
    )
    s = (await dmSnap(encounterId)).state
    expect(s.creatures.find((c) => c.id === mageC.id)!.concentration).not.toBeNull()
  })

  it('rejects stale and out-of-turn commands; concurrent advances apply once', async () => {
    const s = (await dmSnap(encounterId)).state
    const current = turnId(s)
    const notMine = await send('p2', encounterId, {
      kind: 'turn.end_mine',
      expectedTurnOccurrenceId: current,
    })
    expect(notMine.body).toMatchObject({ ok: false, error: { code: 'not_active_turn' } })

    const [player, dm] = await Promise.all([
      send('p1', encounterId, { kind: 'turn.end_mine', expectedTurnOccurrenceId: current }),
      send('owner', encounterId, { kind: 'turn.advance', expectedTurnOccurrenceId: current }),
    ])
    const statuses = [player.body, dm.body].map((b) =>
      b.ok === true
        ? (b as { result: { status: string } }).result.status
        : (b as { error: { code: string } }).error.code,
    )
    expect(statuses.filter((x) => x === 'applied')).toHaveLength(1)
    const next = (await dmSnap(encounterId)).state
    expect(next.turn!.seq).toBe(s.turn!.seq + 1)

    // A stale client replaying the old turn guard is a receipted no-op, never a second advance.
    const stale = await ok(
      send('owner', encounterId, { kind: 'turn.advance', expectedTurnOccurrenceId: current }),
    )
    expect(stale.result!.status).toBe('stale_noop')
    expect((await dmSnap(encounterId)).state.turn!.seq).toBe(next.turn!.seq)
  })

  it('holds conditional damage pending for the DM and corrects history', async () => {
    let s = (await dmSnap(encounterId)).state
    const shadeC = s.creatures.find((c) => c.dmLabel === 'DM Shape 1')!
    const res = await ok(
      send('owner', encounterId, {
        kind: 'damage.submit',
        targetPublicId: shadeC.publicId,
        components: [{ type: 'radiant', amount: 6 }],
      }),
    )
    expect(res.result!.status).toBe('applied')
    s = (await dmSnap(encounterId)).state
    const pending = s.ledger.find(
      (e) => e.kind === 'damage' && e.targetId === shadeC.id && e.status === 'pending',
    )
    expect(pending).toBeTruthy()
    expect(s.creatures.find((c) => c.id === shadeC.id)!.hp.current).toBe(shadeC.hp.current)
    await ok(
      send('owner', encounterId, {
        kind: 'damage.resolve',
        damageEntryId: pending!.id,
        resolution: { kind: 'apply_option', optionId: 'shadow_ward' },
      }),
    )
    s = (await dmSnap(encounterId)).state
    expect(shadeC.hp.current - s.creatures.find((c) => c.id === shadeC.id)!.hp.current).toBe(3)

    // Historical correction: the first mage hit was really 10 slashing (no fire).
    const mageC = s.creatures.find((c) => c.dmLabel === 'DM Caster 1')!
    const before = mageC.hp.current
    await ok(
      send('owner', encounterId, {
        kind: 'damage.correct',
        damageEntryId: mageHitEntryId,
        components: [{ type: 'slashing', amount: 10 }],
        reason: 'Lorem correction',
      }),
    )
    s = (await dmSnap(encounterId)).state
    expect(before - s.creatures.find((c) => c.id === mageC.id)!.hp.current).toBe(3)

    // Flat reduction defined on the imported raider applies before resistance.
    const raiderC = s.creatures.find((c) => c.dmLabel === 'DM Raider 1')!
    await ok(
      send('owner', encounterId, {
        kind: 'damage.submit',
        targetPublicId: raiderC.publicId,
        components: [{ type: 'slashing', amount: 5 }],
      }),
    )
    s = (await dmSnap(encounterId)).state
    expect(raiderC.hp.current - s.creatures.find((c) => c.id === raiderC.id)!.hp.current).toBe(3)
  })

  it('reveals hidden creatures only after the DM reveals them', async () => {
    let { text } = await playerSnap('p2', encounterId)
    const s = (await dmSnap(encounterId)).state
    const shadeC = s.creatures.find((c) => c.dmLabel === 'DM Shape 1')!
    expect(text).not.toContain(shadeC.publicId)
    expect(text).not.toContain('DM Shape 1')
    await ok(
      send('owner', encounterId, {
        kind: 'creature.set_visibility',
        creatureId: shadeC.id,
        visibility: 'visible',
      }),
    )
    ;({ text } = await playerSnap('p2', encounterId))
    expect(text).not.toContain(SECRET_NOTE)
    expect(text).not.toContain('DM Shape 1')
    // Never the stat block, even once visible.
    expect(text).not.toContain('chill_touch')
  })

  it('unlocks collaboration in round 2 and records intel', async () => {
    let s = (await dmSnap(encounterId)).state
    while (s.round < 2) s = await dmAdvance(encounterId)
    const mageC = s.creatures.find((c) => c.dmLabel === 'DM Caster 1')!
    await ok(
      send('p1', encounterId, {
        kind: 'nickname.set',
        creaturePublicId: mageC.publicId,
        nickname: 'Lorem',
      }),
    )
    await ok(
      send('p2', encounterId, {
        kind: 'nickname.set',
        creaturePublicId: mageC.publicId,
        nickname: 'Ipsum',
      }),
    )
    await ok(
      send('p1', encounterId, {
        kind: 'intel.update',
        creaturePublicId: mageC.publicId,
        expectedRev: 0,
        patch: { believedBloodied: 'yes' },
      }),
    )
    const stale = await send('p2', encounterId, {
      kind: 'intel.update',
      creaturePublicId: mageC.publicId,
      expectedRev: 0,
      patch: { believedBloodied: 'no' },
    })
    expect(stale.body).toMatchObject({ ok: false, error: { code: 'stale_revision' } })
    const { snap } = await playerSnap('p2', encounterId)
    expect(
      snap.collab.intel.find((i) => i.creaturePublicId === mageC.publicId)?.believedBloodied,
    ).toBe('yes')
  })

  it('delivers suggestions on the recipient turn, expires them after, and honours opt-out', async () => {
    // Round 2: Character One suggests something for Character Two's upcoming turn this round.
    await ok(
      send('p1', encounterId, {
        kind: 'suggestion.upsert',
        recipientParticipantId: seat.p2,
        text: 'Lorem ipsum plan',
      }),
    )
    let p2 = await playerSnap('p2', encounterId)
    expect(p2.snap.collab.suggestions).toHaveLength(0) // pending: not visible to the recipient yet
    const p1 = await playerSnap('p1', encounterId)
    expect(p1.snap.collab.suggestions.map((x) => x.status)).toEqual(['pending'])

    let s = (await dmSnap(encounterId)).state
    const p2Slot = slotOf(s, (x) => x.kind === 'participant' && x.participantId === seat.p2)
    while (s.turn!.slotId !== p2Slot.id) s = await dmAdvance(encounterId)
    p2 = await playerSnap('p2', encounterId)
    expect(p2.snap.collab.suggestions.map((x) => x.status)).toEqual(['delivered'])

    await ok(
      send('p2', encounterId, { kind: 'turn.end_mine', expectedTurnOccurrenceId: turnId(s) }),
    )
    p2 = await playerSnap('p2', encounterId)
    expect(p2.snap.collab.suggestions).toHaveLength(0)
    const sender = await playerSnap('p1', encounterId)
    expect(sender.snap.collab.suggestions.map((x) => x.status)).toEqual(['expired'])

    await ok(send('p2', encounterId, { kind: 'suggestions.set_opt_out', optOut: true }))
    expect((await playerSnap('p2', encounterId)).snap.collab.suggestionsOptOut).toBe(true)
    expect(
      (await dmSnap(encounterId)).seats.find((x) => x.participantId === seat.p2)!.suggestionsOptOut,
    ).toBe(true)
    const refused = await send('p1', encounterId, {
      kind: 'suggestion.upsert',
      recipientParticipantId: seat.p2,
      text: 'Lorem again',
    })
    expect(refused.body.ok).toBe(false)
  })

  it('recovers after a refresh: same snapshot, old guards are no-ops', async () => {
    const before = await dmSnap(encounterId)
    const again = await dmSnap(encounterId)
    expect(again.version).toBe(before.version)
    const { snap } = await playerSnap('p1', encounterId)
    expect(snap.version).toBe(before.version)
    const stale = await ok(
      send('owner', encounterId, { kind: 'turn.advance', expectedTurnOccurrenceId: randomUUID() }),
    )
    expect(stale.result!.status).toBe('stale_noop')
    expect((await dmSnap(encounterId)).version).toBe(before.version)
  })

  it('denies strangers and keeps seats separate', async () => {
    const res = await call(services.snapshot, 'stranger', { encounterId })
    expect(res.body).toMatchObject({ ok: false, error: { code: 'not_a_member' } })
    const cmd = await send('stranger', encounterId, { kind: 'initiative.submit', initiative: 1 })
    expect(cmd.body.ok).toBe(false)
    await ok(send('p1', encounterId, { kind: 'notes.save', text: 'Lorem private' }))
    const other = await playerSnap('p2', encounterId)
    expect(other.text).not.toContain('Lorem private')
  })

  it('completes with recap statistics from confirmed history and closes the invite', async () => {
    await ok(
      send('owner', encounterId, {
        kind: 'encounter.end',
        confirm: true,
        finishWithUnresolved: true,
      }),
    )
    const s = (await dmSnap(encounterId)).state
    expect(s.status).toBe('completed')
    const { snap } = await playerSnap('p1', encounterId)
    const recap = snap.public.recap!
    expect(recap).toBeTruthy()
    expect(recap.nameChanges).toBe(2)
    // Character One's only hit was corrected to 10 slashing -> 10 effective.
    expect(recap.mostDamage?.participantIds).toEqual([seat.p1])
    expect(recap.totalPartyDamage).toBe(10)
    const lookup = await call(services.joinLookup, 'stranger', { code: joinCode })
    expect(lookup.body.ok).toBe(false)
    const late = await send('p1', encounterId, {
      kind: 'nickname.set',
      creaturePublicId: s.creatures[0]!.publicId,
      nickname: 'Late',
    })
    expect(late.body.ok).toBe(false)
  })
})

// ---------------------------------------------------------------------------------------------

describe('legendary and villain interludes through the real API', () => {
  let encounterId = ''
  let colossusId = ''

  it('starts a solo encounter and resolves both interludes before the creature turn', async () => {
    const colossus = await importCreature(placeholderColossus)
    const party = await library({ op: 'party.save', characterName: 'Solo LastName' })
    const now = new Date().toISOString()
    const prepared: PreparedEncounterV1 = {
      schemaVersion: 1,
      id: randomUUID(),
      name: 'Lorem Solo',
      participants: [
        {
          kind: 'roster',
          id: randomUUID(),
          partyCharacterId: (party.body.value as { id: string }).id,
          displayName: 'Solo LastName',
        },
      ],
      creatures: [
        {
          entryId: randomUUID(),
          creatureId: colossus.id,
          snapshot: colossus.definition,
          snapshotTakenAt: now,
          allegiance: 'enemy',
          visibility: 'visible',
          grouping: 'individual',
          sharedInitiative: null,
          instances: [instance('Colossus', 10)],
        },
      ],
      createdAt: now,
      updatedAt: now,
    }
    await ok(library({ op: 'prepared.save', encounter: prepared }))
    const start = await manage({
      op: 'start',
      requestId: randomUUID(),
      preparedEncounterId: prepared.id,
    })
    const { encounterId: id, joinCode } = start.body.value as {
      encounterId: string
      joinCode: string
    }
    encounterId = id
    let s = (await dmSnap(encounterId)).state
    const pc = s.participants[0]!.id
    colossusId = s.creatures[0]!.id
    await ok(call(services.joinClaim, 'p1', { code: joinCode, participantId: pc }))
    await ok(send('p1', encounterId, { kind: 'initiative.submit', initiative: 15 }))
    await ok(send('owner', encounterId, { kind: 'combat.begin' }))

    s = (await dmSnap(encounterId)).state
    const pcTurn = turnId(s)
    await ok(send('p1', encounterId, { kind: 'turn.end_mine', expectedTurnOccurrenceId: pcTurn }))
    s = (await dmSnap(encounterId)).state
    expect(s.interlude?.kind).toBe('legendary')
    const blocked = await send('owner', encounterId, {
      kind: 'turn.advance',
      expectedTurnOccurrenceId: turnId(s),
    })
    expect(blocked.body).toMatchObject({ ok: false, error: { code: 'interlude_pending' } })
    const { snap } = await playerSnap('p1', encounterId)
    expect(snap.public.turn?.betweenTurns).toBe(true)

    await ok(
      send('owner', encounterId, {
        kind: 'interlude.resolve',
        expectedTurnOccurrenceId: turnId(s),
        action: { kind: 'use', creatureId: colossusId, abilityId: 'legendary_step' },
      }),
    )
    s = (await dmSnap(encounterId)).state
    expect(s.interlude?.kind).toBe('villain')
    await ok(
      send('owner', encounterId, {
        kind: 'interlude.resolve',
        expectedTurnOccurrenceId: turnId(s),
        action: { kind: 'use', creatureId: colossusId, abilityId: 'villain_opener' },
      }),
    )
    s = (await dmSnap(encounterId)).state
    expect(s.interlude).toBeNull()
    expect(s.turn!.slotId).toBe(s.slots.find((x) => x.kind === 'creatures')!.id)
    const playerText = (await playerSnap('p1', encounterId)).text
    expect(playerText).not.toContain('villain_opener')
    expect(playerText).not.toContain('legendary_pool')
  })
})
