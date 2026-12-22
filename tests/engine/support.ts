import type { Command } from '../../src/schemas/commands'
import type { CreatureDefinitionV1 } from '../../src/schemas/creature'
import type { ApiError } from '../../src/schemas/errors'
import type { LiveStateV1 } from '../../src/schemas/live-state'
import type { PreparedEncounterV1 } from '../../src/schemas/library'
import type { Prompt } from '../../src/schemas/prompts'
import { createLobbyState } from '../../src/domain/lobby'
import { reduce } from '../../src/domain/reducer'
import { skirmishLobby } from '../../src/fixtures/states'
import type { EngineContext } from '../../src/domain/engine-context'
import type { ReducerOutcome } from '../../src/domain/contract'
import { NS, T0, fid } from '../../src/fixtures/ids'

/**
 * Deterministic engine simulator for tests: seeded ids, a manual clock and trusted actors.
 * Mirrors what the server pipeline supplies (actor, time, version, ids) without any I/O.
 */

export const DM_USER = fid(NS.user, 1)
const ENGINE_NS = 0xe0
const PUBLIC_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZabcdefghjkmnpqrstuvwxyz23456789'

export type Ok = Extract<ReducerOutcome, { ok: true }>

export class Sim {
  state: LiveStateV1
  version: number
  clockMs: number
  private seq = 0
  library = new Map<string, CreatureDefinitionV1>()

  constructor(state: LiveStateV1, opts: { version?: number; clockMs?: number } = {}) {
    this.state = structuredClone(state)
    this.version = opts.version ?? 1
    this.clockMs = opts.clockMs ?? T0 + 3_600_000
  }

  get now(): string {
    return new Date(this.clockMs).toISOString()
  }

  tick(seconds = 1): this {
    this.clockMs += seconds * 1000
    return this
  }

  newId = (): string => fid(ENGINE_NS, ++this.seq)

  newPublicId = (): string => {
    let n = ++this.seq * 7919 + 104729
    let out = 'e_'
    for (let i = 0; i < 12; i++) {
      out += PUBLIC_ALPHABET[n % PUBLIC_ALPHABET.length]
      n = Math.floor(n / PUBLIC_ALPHABET.length) + i * 31
    }
    return out
  }

  context(actor: EngineContext['actor'], commandId?: string): EngineContext {
    return {
      actor,
      now: this.now,
      nextVersion: this.version + 1,
      newId: this.newId,
      newPublicId: this.newPublicId,
      commandId: commandId ?? this.newId(),
      loadCreatureDefinition: (id) => this.library.get(id),
    }
  }

  /** Run a command; commit on success (advances version and clock). */
  run(actor: EngineContext['actor'], command: Command): ReducerOutcome {
    const out = reduce(this.state, command, this.context(actor))
    if (out.ok) {
      this.state = out.state
      this.version += 1
    }
    this.tick()
    return out
  }

  dm(command: Command): Ok {
    return expectOk(this.run({ userId: DM_USER, role: 'dm' }, command))
  }

  dmErr(command: Command): ApiError {
    return expectErr(this.run({ userId: DM_USER, role: 'dm' }, command))
  }

  player(participantId: string, command: Command): Ok {
    return expectOk(this.run(playerActor(participantId), command))
  }

  playerErr(participantId: string, command: Command): ApiError {
    return expectErr(this.run(playerActor(participantId), command))
  }

  get turnId(): string {
    const t = this.state.turn
    if (!t) throw new Error('No turn')
    return t.occurrenceId
  }

  creature(id: string) {
    const c = this.state.creatures.find((x) => x.id === id)
    if (!c) throw new Error(`No creature ${id}`)
    return c
  }

  creatureByLabel(dmLabel: string) {
    const c = this.state.creatures.find((x) => x.dmLabel === dmLabel)
    if (!c) throw new Error(`No creature labelled ${dmLabel}`)
    return c
  }

  slotOf(creatureId: string) {
    return this.state.slots.find((s) => s.creatureIds.includes(creatureId))!
  }

  participantSlot(participantId: string) {
    return this.state.slots.find((s) => s.participantId === participantId)!
  }

  get currentSlot() {
    return this.state.slots.find((s) => s.id === this.state.turn?.slotId)!
  }

  openPrompts<K extends Prompt['kind']>(kind?: K): Extract<Prompt, { kind: K }>[] {
    return this.state.prompts.filter(
      (p) => (p.status === 'open' || p.status === 'deferred') && (!kind || p.kind === kind),
    ) as Extract<Prompt, { kind: K }>[]
  }

  /** DM advances (ending any end-turn reminder) until `slotId` holds the turn. */
  advanceTo(slotId: string, maxSteps = 50): void {
    for (let i = 0; i < maxSteps; i++) {
      if (this.state.turn?.slotId === slotId && this.state.turn.endedAt === null) return
      if (this.state.interlude) {
        this.dm({
          kind: 'interlude.resolve',
          expectedTurnOccurrenceId: this.turnId,
          action: { kind: 'skip' },
        })
        continue
      }
      this.dm({ kind: 'turn.advance', expectedTurnOccurrenceId: this.turnId })
    }
    throw new Error(`Could not reach slot ${slotId}`)
  }
}

/** A fresh lobby built by the engine from a prepared encounter. */
export function lobbySim(prepared: PreparedEncounterV1): {
  sim: Sim
  /** prepared participant id -> live participant id */
  pid: (preparedId: string) => string
} {
  const sim = new Sim(skirmishLobby)
  const { state, participantIds } = createLobbyState(prepared, {
    encounterId: fid(NS.encounter, 50),
    now: sim.now,
    newId: sim.newId,
    newPublicId: sim.newPublicId,
  })
  sim.state = state
  return {
    sim,
    pid: (id) => {
      const live = participantIds[id]
      if (!live) throw new Error(`No participant ${id}`)
      return live
    },
  }
}

export const playerUser = (participantId: string) =>
  fid(NS.user, 100 + Number.parseInt(participantId.slice(-8), 16))

export const playerActor = (participantId: string): EngineContext['actor'] => ({
  userId: playerUser(participantId),
  role: 'player',
  participantId,
})

export function expectOk(out: ReducerOutcome): Ok {
  if (!out.ok) throw new Error(`Expected ok, got ${out.error.code}: ${out.error.message}`)
  return out
}

export function expectErr(out: ReducerOutcome): ApiError {
  if (out.ok) throw new Error('Expected an error, command succeeded')
  return out.error
}

/** Every string a player-facing document contains, for leak scans. */
export function serialized(value: unknown): string {
  return JSON.stringify(value)
}
