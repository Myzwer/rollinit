import {
  FIXTURE_PROJECTIONS,
  FIXTURE_STATES,
  FIXTURE_VERSIONS,
  LIBRARY_RECORDS,
  PARTY_ROSTER,
  PREPARED_SKIRMISH,
  intel,
  journal,
  nicknameEvents,
  privateNoteForPc1,
  suggestion,
} from '@/fixtures'
import { COMMAND_META, CommandEnvelope, type CommandResponse } from '@/schemas/commands'
import type { ConnectionStatus, EncounterSnapshot, RealtimeSignal } from '@/schemas/contracts'
import { makeError } from '@/schemas/errors'
import { DEFAULT_APP_SETTINGS } from '@/schemas/features'
import { PlayerSnapshot } from '@/schemas/contracts'
import type { CreatureRecordV1, PartyCharacterV1, PreparedEncounterV1 } from '@/schemas/library'
import { EXPORT_FORMAT } from '@/schemas/export'
import { fail, ok } from '../types'
import type {
  Adapters,
  AdapterResult,
  EncounterListItem,
  Identity,
  RealtimeHandlers,
} from '../types'

/**
 * Mock adapters backed by the synthetic fixtures. They exist so features can be built and
 * tested in parallel BEFORE the real backend/engine exist. Behavior is deliberately simple:
 *
 *  - snapshots come from fixtures (DM or player shape per `role`) and are re-validated with the
 *    real strict schemas, so a mock can never drift from the contract;
 *  - `CommandAdapter.submit` validates the envelope, role, lifecycle and idempotency using the
 *    real COMMAND_META, records the command, and bumps the mock version. It does NOT run game
 *    logic (that is the Phase 1 engine); the fixture state does not change.
 */

export type FixtureScenario = keyof typeof FIXTURE_STATES

export interface MockOptions {
  role: 'dm' | 'player'
  scenario?: FixtureScenario
  /** Which seat the mock player holds (index into the scenario's participants). */
  seatIndex?: number
}

export interface MockControl {
  /** Commands accepted by the mock command adapter, in order. */
  submitted: CommandEnvelope[]
  setScenario(scenario: FixtureScenario): void
  /** Simulate a server commit: bump version and notify subscribers (signal only). */
  commit(): void
  emit(signal: RealtimeSignal): void
  setConnection(status: ConnectionStatus): void
  version(): number
}

export function createMockAdapters(options: MockOptions): {
  adapters: Adapters
  control: MockControl
} {
  let scenario: FixtureScenario = options.scenario ?? 'skirmishRound2'
  let versionOffset = 0
  const handlers = new Set<{ encounterId: string; h: RealtimeHandlers }>()
  const submitted: CommandEnvelope[] = []
  const seen = new Map<string, CommandResponse>()
  let connection: ConnectionStatus = 'live'

  const version = () => FIXTURE_VERSIONS[scenario] + versionOffset
  const state = () => FIXTURE_STATES[scenario]

  const snapshot = (): EncounterSnapshot => {
    const s = state()
    if (options.role === 'dm') {
      return {
        role: 'dm',
        encounterId: s.encounterId,
        version: version(),
        state: s,
        seats: s.participants.map((p) => ({
          participantId: p.id,
          claimed: true,
          suggestionsOptOut: false,
        })),
      }
    }
    const proj = FIXTURE_PROJECTIONS[scenario]
    const seat = proj.seats[options.seatIndex ?? 0]!
    return PlayerSnapshot.parse({
      role: 'player',
      encounterId: s.encounterId,
      version: version(),
      public: { ...proj.public, version: version() },
      seat: { ...seat, version: version() },
      collab: {
        nicknameEvents,
        intel,
        journal,
        privateNote:
          seat.participantId === privateNoteForPc1.participantId ? privateNoteForPc1 : null,
        suggestions: [suggestion],
        suggestionsOptOut: false,
      },
    })
  }

  const identity: Identity = {
    userId: '00000000-0000-4000-8000-0000000000aa',
    kind: options.role === 'dm' ? 'owner' : 'guest',
  }

  const adapters: Adapters = {
    identity: {
      current: async () => identity,
      signInOwner: async () => ok(identity),
      ensureGuest: async () => ok(identity),
      signOut: async () => {},
      lookupLobby: async (code) => {
        if (code === 'INVALID00')
          return fail(makeError('invite_invalid', 'That join code did not work.'))
        const s = FIXTURE_STATES.skirmishLobby
        return ok({
          encounterId: s.encounterId,
          name: s.name,
          status: 'lobby' as const,
          seats: s.participants.map((p) => ({
            participantId: p.id,
            displayName: p.displayName,
            claimed: false,
          })),
        })
      },
      claimSeat: async ({ participantId }) =>
        ok({ encounterId: FIXTURE_STATES.skirmishLobby.encounterId, participantId }),
    },

    commands: {
      submit: async (raw): Promise<CommandResponse> => {
        const parsed = CommandEnvelope.safeParse(raw)
        if (!parsed.success)
          return { ok: false, error: makeError('invalid_command', 'The command is not valid.') }
        const { commandId, command } = parsed.data
        const prior = seen.get(commandId)
        if (prior) {
          return prior.ok ? { ok: true, result: { ...prior.result, status: 'duplicate' } } : prior
        }
        const meta = COMMAND_META[command.kind]
        let response: CommandResponse
        if (!(meta.actors as readonly string[]).includes(options.role)) {
          response = { ok: false, error: makeError('forbidden', 'You cannot do that.') }
        } else if (!(meta.lifecycle as readonly string[]).includes(state().status)) {
          response = {
            ok: false,
            error: makeError('invalid_lifecycle', 'That is not available right now.'),
          }
        } else {
          submitted.push(parsed.data)
          versionOffset += 1
          response = {
            ok: true,
            result: { status: 'applied', commandId, encounterVersion: version() },
          }
          for (const { encounterId, h } of handlers)
            h.onSignal({ encounterId, scope: 'projection', version: version() })
        }
        seen.set(commandId, response)
        return response
      },
    },

    snapshots: { fetch: async () => ok(snapshot()) },

    realtime: {
      subscribe(encounterId, h) {
        const entry = { encounterId, h }
        handlers.add(entry)
        h.onStatus(connection)
        return () => handlers.delete(entry)
      },
    },

    health: {
      check: async () => ({
        status: 'ok' as const,
        checkedAt: new Date().toISOString(),
        database: 'ok' as const,
      }),
    },

    library: createMockLibrary(),
  }

  const control: MockControl = {
    submitted,
    setScenario: (s) => {
      scenario = s
      versionOffset = 0
    },
    commit: () => {
      versionOffset += 1
      for (const { encounterId, h } of handlers)
        h.onSignal({ encounterId, scope: 'projection', version: version() })
    },
    emit: (signal) => {
      for (const { h } of handlers) h.onSignal(signal)
    },
    setConnection: (status) => {
      connection = status
      for (const { h } of handlers) h.onStatus(status)
    },
    version,
  }
  return { adapters, control }
}

function createMockLibrary(): Adapters['library'] {
  let creatures: CreatureRecordV1[] = Object.values(LIBRARY_RECORDS)
  let party: PartyCharacterV1[] = [...PARTY_ROSTER]
  let prepared: PreparedEncounterV1[] = [PREPARED_SKIRMISH]
  let settings = DEFAULT_APP_SETTINGS
  const now = () => new Date().toISOString()
  const id = () => crypto.randomUUID()
  const list = <T>(items: T[]): Promise<AdapterResult<T[]>> =>
    Promise.resolve(ok(structuredClone(items)))

  return {
    listCreatures: () => list(creatures.filter((c) => c.deletedAt === null)),
    saveCreature: async ({ id: existing, definition, privateSourceText }) => {
      const rec: CreatureRecordV1 = {
        id: existing ?? id(),
        definition,
        ...(privateSourceText ? { privateSourceText } : {}),
        deletedAt: null,
        createdAt: creatures.find((c) => c.id === existing)?.createdAt ?? now(),
        updatedAt: now(),
      }
      creatures = [...creatures.filter((c) => c.id !== rec.id), rec]
      return ok(rec)
    },
    deleteCreature: async (target) => {
      creatures = creatures.map((c) => (c.id === target ? { ...c, deletedAt: now() } : c)) // soft delete
      return ok(undefined)
    },
    listParty: () => list(party),
    saveParty: async ({ id: existing, characterName, playerName }) => {
      const rec: PartyCharacterV1 = {
        id: existing ?? id(),
        characterName,
        ...(playerName ? { playerName } : {}),
        createdAt: party.find((p) => p.id === existing)?.createdAt ?? now(),
        updatedAt: now(),
      }
      party = [...party.filter((p) => p.id !== rec.id), rec]
      return ok(rec)
    },
    deleteParty: async (target) => {
      party = party.filter((p) => p.id !== target)
      return ok(undefined)
    },
    listEncounters: async () => {
      const items: EncounterListItem[] = prepared.map((p) => ({
        id: p.id,
        name: p.name,
        status: 'prepared',
        updatedAt: now(),
      }))
      return ok(items)
    },
    listPrepared: () => list(prepared),
    savePrepared: async (input) => {
      prepared = [...prepared.filter((p) => p.id !== input.id), input]
      return ok(input)
    },
    deletePrepared: async (target) => {
      prepared = prepared.filter((p) => p.id !== target)
      return ok(undefined)
    },
    startEncounter: async () =>
      ok({ encounterId: FIXTURE_STATES.skirmishLobby.encounterId, joinCode: 'MOCKJOIN1234' }),
    replaceJoinCode: async (encounterId) => ok({ encounterId, joinCode: 'MOCKJOIN5678' }),
    getSettings: async () => ok(settings),
    saveSettings: async (s) => {
      settings = s
      return ok(s)
    },
    exportAll: async () =>
      ok({
        format: EXPORT_FORMAT,
        schemaVersion: 1 as const,
        exportedAt: now(),
        settings,
        creatures: creatures.filter((c) => c.deletedAt === null),
        party,
        preparedEncounters: prepared,
      }),
    planImport: async () => ok({ create: 0, skip: 0, replace: 0, conflicts: [] }),
    applyImport: async () => ok({ create: 0, skip: 0, replace: 0, conflicts: [] }),
  }
}
