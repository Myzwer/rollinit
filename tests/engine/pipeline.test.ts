import { randomUUID } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import { MemoryEncounterStore } from '../../api/_lib/memory-store'
import { processCommand } from '../../api/_lib/pipeline'
import type { PipelineDeps } from '../../api/_lib/ports'
import { reduce } from '../../src/domain/reducer'
import type { Command, CommandResponse } from '../../src/schemas/commands'
import { NS, PUBLIC_IDS, fid } from '../../src/fixtures/ids'
import { ENCOUNTER_SKIRMISH_ID, P, S, skirmishRound1 } from '../../src/fixtures/states'

const DM = fid(NS.user, 1)
const PLAYER1 = fid(NS.user, 11)
const PLAYER2 = fid(NS.user, 12)

function setup() {
  const store = new MemoryEncounterStore()
  store.seed(DM, skirmishRound1, 10)
  store.claim(ENCOUNTER_SKIRMISH_ID, PLAYER1, P.pc1)
  store.claim(ENCOUNTER_SKIRMISH_ID, PLAYER2, P.pc2)
  let clock = Date.parse('2026-12-22T21:00:00Z')
  const deps: PipelineDeps = {
    store,
    reducer: reduce,
    now: () => new Date((clock += 1000)).toISOString(),
    newId: randomUUID,
    newPublicId: () => `e_${randomUUID().replace(/-/g, '').slice(0, 16)}`,
  }
  const send = (userId: string, command: Command, commandId: string = randomUUID()) =>
    processCommand(deps, userId, { commandId, encounterId: ENCOUNTER_SKIRMISH_ID, command })
  const state = async () => (await store.load(ENCOUNTER_SKIRMISH_ID))!
  return { store, send, state }
}

const ok = (r: CommandResponse) => {
  if (!r.ok) throw new Error(`${r.error.code}: ${r.error.message}`)
  return r.result
}

describe('engine through the command pipeline', () => {
  it('simultaneous DM advance and player End Turn advance exactly once', async () => {
    const { send, state } = setup()
    // Move to Character Two's turn so both the DM and that player can end it.
    let rec = await state()
    while (rec.state.turn!.slotId !== S.pc2) {
      ok(
        await send(DM, {
          kind: 'turn.advance',
          expectedTurnOccurrenceId: rec.state.turn!.occurrenceId,
        }),
      )
      rec = await state()
    }
    const occurrence = rec.state.turn!.occurrenceId
    const before = rec.version
    const [a, b] = await Promise.all([
      send(DM, { kind: 'turn.advance', expectedTurnOccurrenceId: occurrence }),
      send(PLAYER2, { kind: 'turn.end_mine', expectedTurnOccurrenceId: occurrence }),
    ])
    const statuses = [ok(a).status, ok(b).status].sort()
    expect(statuses).toEqual(['applied', 'stale_noop'])
    const after = await state()
    expect(after.version).toBe(before + 1)
    expect(after.state.turn!.slotId).not.toBe(S.pc2)
    expect(after.state.turn!.occurrenceId).not.toBe(occurrence)
  })

  it('a replayed command after 60 later commands is a duplicate with no mutation', async () => {
    const { send, state } = setup()
    const commandId = randomUUID()
    const hit: Command = {
      kind: 'damage.submit',
      targetPublicId: PUBLIC_IDS.raider2,
      components: [{ type: 'slashing', amount: 1 }],
    }
    const first = ok(await send(PLAYER1, hit, commandId))
    expect(first.status).toBe('applied')
    for (let i = 0; i < 60; i++) {
      ok(
        await send(DM, {
          kind: 'creature.set_public_label',
          creatureId: skirmishRound1.creatures[0]!.id,
          label: `Lorem ${i}`,
        }),
      )
    }
    const before = await state()
    const replay = ok(await send(PLAYER1, hit, commandId))
    expect(replay.status).toBe('duplicate')
    expect(replay.encounterVersion).toBe(first.encounterVersion)
    expect(replay.data).toEqual(first.data)
    const after = await state()
    expect(after.version).toBe(before.version)
    expect(after.state.ledger).toHaveLength(before.state.ledger.length)
  })

  it('rejects a reused command id with a different payload or actor', async () => {
    const { send } = setup()
    const commandId = randomUUID()
    const hit: Command = {
      kind: 'damage.submit',
      targetPublicId: PUBLIC_IDS.raider2,
      components: [{ type: 'slashing', amount: 1 }],
    }
    ok(await send(PLAYER1, hit, commandId))
    const changed = await send(
      PLAYER1,
      { ...hit, components: [{ type: 'slashing', amount: 2 }] },
      commandId,
    )
    expect(!changed.ok && changed.error.code).toBe('command_id_reused')
    const other = await send(PLAYER2, hit, commandId)
    expect(!other.ok && other.error.code).toBe('command_id_reused')
  })

  it('a delayed End Turn after a DM rewind is a safe no-op (occurrence ids never reused)', async () => {
    const { send, state } = setup()
    let rec = await state()
    // DM rewinds to Character One's slot: a NEW occurrence for the same slot.
    ok(
      await send(DM, {
        kind: 'turn.select',
        expectedTurnOccurrenceId: rec.state.turn!.occurrenceId,
        slotId: S.pc1,
      }),
    )
    rec = await state()
    const fresh = rec.state.turn!.occurrenceId
    const original = skirmishRound1.turn!.occurrenceId
    expect(fresh).not.toBe(original)
    // A request bound to an older occurrence for the same seat does nothing.
    const stale = ok(
      await send(PLAYER1, { kind: 'turn.end_mine', expectedTurnOccurrenceId: original }),
    )
    expect(stale.status).toBe('stale_noop')
    expect((await state()).state.turn!.occurrenceId).toBe(fresh)
    // The current one works exactly once.
    ok(await send(PLAYER1, { kind: 'turn.end_mine', expectedTurnOccurrenceId: fresh }))
    const again = ok(
      await send(PLAYER1, { kind: 'turn.end_mine', expectedTurnOccurrenceId: fresh }),
    )
    expect(again.status).toBe('stale_noop')
  })

  it('never trusts client-supplied actors, roles or state', async () => {
    const { store } = setup()
    const deps: PipelineDeps = {
      store,
      reducer: reduce,
      now: () => new Date().toISOString(),
      newId: randomUUID,
      newPublicId: () => `e_${randomUUID().replace(/-/g, '').slice(0, 16)}`,
    }
    const forged = await processCommand(deps, PLAYER1, {
      commandId: randomUUID(),
      encounterId: ENCOUNTER_SKIRMISH_ID,
      actor: { role: 'dm' },
      command: { kind: 'encounter.pause' },
    })
    expect(!forged.ok && forged.error.code).toBe('invalid_command')
    const asPlayer = await processCommand(deps, PLAYER1, {
      commandId: randomUUID(),
      encounterId: ENCOUNTER_SKIRMISH_ID,
      command: { kind: 'encounter.pause' },
    })
    expect(!asPlayer.ok && asPlayer.error.code).toBe('forbidden')
    const stranger = await processCommand(deps, fid(NS.user, 99), {
      commandId: randomUUID(),
      encounterId: ENCOUNTER_SKIRMISH_ID,
      command: { kind: 'encounter.pause' },
    })
    expect(!stranger.ok && stranger.error.code).toBe('not_a_member')
  })

  it('commits projections for the public channel and every seat', async () => {
    const { send, store } = setup()
    ok(
      await send(PLAYER1, {
        kind: 'damage.submit',
        targetPublicId: PUBLIC_IDS.raider2,
        components: [{ type: 'slashing', amount: 4 }],
      }),
    )
    const last = store.commits.at(-1)!
    expect(last.projections.map((p) => p.audience).sort()).toEqual(
      ['public', P.pc1, P.pc2, P.pc3].sort(),
    )
    expect(last.newState?.ledger.at(-1)?.commandId).toBeDefined()
  })
})
