import type { AppSettingsV1 } from '../../src/schemas/features.js'
import type {
  CreatureRecordV1,
  PartyCharacterV1,
  PreparedEncounterV1,
} from '../../src/schemas/library.js'
import type { LibraryStore, RestoreWrites } from './_store.js'

interface OwnerData {
  creatures: Map<string, CreatureRecordV1>
  party: Map<string, PartyCharacterV1>
  prepared: Map<string, PreparedEncounterV1>
  settings: AppSettingsV1 | null
}

/** In-memory LibraryStore for tests. Not a security boundary. */
export class MemoryLibraryStore implements LibraryStore {
  private readonly owners = new Set<string>()
  private readonly data = new Map<string, OwnerData>()
  /** Test hook: make the next applyRestore fail before writing anything. */
  failNextRestore = false

  addOwner(userId: string): void {
    this.owners.add(userId)
  }

  private of(ownerId: string): OwnerData {
    let d = this.data.get(ownerId)
    if (!d) {
      d = { creatures: new Map(), party: new Map(), prepared: new Map(), settings: null }
      this.data.set(ownerId, d)
    }
    return d
  }

  async isOwner(userId: string) {
    return this.owners.has(userId)
  }

  async listCreatures(ownerId: string) {
    return structuredClone([...this.of(ownerId).creatures.values()])
  }
  async getCreature(ownerId: string, id: string) {
    const c = this.of(ownerId).creatures.get(id)
    return c ? structuredClone(c) : null
  }
  async putCreature(ownerId: string, record: CreatureRecordV1) {
    this.of(ownerId).creatures.set(record.id, structuredClone(record))
  }

  async listParty(ownerId: string) {
    return structuredClone([...this.of(ownerId).party.values()])
  }
  async putParty(ownerId: string, record: PartyCharacterV1) {
    this.of(ownerId).party.set(record.id, structuredClone(record))
  }
  async deleteParty(ownerId: string, id: string) {
    return this.of(ownerId).party.delete(id)
  }

  async listPrepared(ownerId: string) {
    return structuredClone([...this.of(ownerId).prepared.values()])
  }
  async putPrepared(ownerId: string, encounter: PreparedEncounterV1) {
    this.of(ownerId).prepared.set(encounter.id, structuredClone(encounter))
  }
  async deletePrepared(ownerId: string, id: string) {
    return this.of(ownerId).prepared.delete(id)
  }

  async getSettings(ownerId: string) {
    const s = this.of(ownerId).settings
    return s ? structuredClone(s) : null
  }
  async putSettings(ownerId: string, settings: AppSettingsV1) {
    this.of(ownerId).settings = structuredClone(settings)
  }

  async applyRestore(ownerId: string, writes: RestoreWrites) {
    if (this.failNextRestore) {
      this.failNextRestore = false
      throw new Error('simulated storage failure')
    }
    const d = this.of(ownerId)
    for (const c of writes.creatures) d.creatures.set(c.id, structuredClone(c))
    for (const p of writes.party) d.party.set(p.id, structuredClone(p))
    for (const e of writes.preparedEncounters) d.prepared.set(e.id, structuredClone(e))
    if (writes.settings) d.settings = structuredClone(writes.settings)
  }
}
