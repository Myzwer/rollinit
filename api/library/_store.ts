import type { AppSettingsV1 } from '../../src/schemas/features.js'
import type {
  CreatureRecordV1,
  PartyCharacterV1,
  PreparedEncounterV1,
} from '../../src/schemas/library.js'

/**
 * Persistence port for owner preparation data. Every method is scoped by the verified owner id.
 * The production implementation is an integration-lead decision (CONTRACTS.md open question 5:
 * service-role table access or new privileged library RPCs); until then the HTTP entrypoint
 * fails closed. `MemoryLibraryStore` mirrors the semantics for tests only.
 */

export interface RestoreWrites {
  creatures: CreatureRecordV1[]
  party: PartyCharacterV1[]
  preparedEncounters: PreparedEncounterV1[]
  /** Present only when the chosen policy restores settings. */
  settings?: AppSettingsV1
}

export interface LibraryStore {
  /** True only for the single owner account (app_owner). Never derived from the request. */
  isOwner(userId: string): Promise<boolean>

  /** Includes soft-deleted records; callers filter. */
  listCreatures(ownerId: string): Promise<CreatureRecordV1[]>
  getCreature(ownerId: string, id: string): Promise<CreatureRecordV1 | null>
  putCreature(ownerId: string, record: CreatureRecordV1): Promise<void>

  listParty(ownerId: string): Promise<PartyCharacterV1[]>
  putParty(ownerId: string, record: PartyCharacterV1): Promise<void>
  deleteParty(ownerId: string, id: string): Promise<boolean>

  listPrepared(ownerId: string): Promise<PreparedEncounterV1[]>
  putPrepared(ownerId: string, encounter: PreparedEncounterV1): Promise<void>
  deletePrepared(ownerId: string, id: string): Promise<boolean>

  getSettings(ownerId: string): Promise<AppSettingsV1 | null>
  putSettings(ownerId: string, settings: AppSettingsV1): Promise<void>

  /** All-or-nothing write of a validated restore (one transaction in SQL). */
  applyRestore(ownerId: string, writes: RestoreWrites): Promise<void>
}
