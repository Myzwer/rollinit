import { AppSettingsV1 } from '../../src/schemas/features.js'
import {
  CreatureRecordV1,
  PartyCharacterV1,
  PreparedEncounterV1,
} from '../../src/schemas/library.js'
import type { LibraryStore, RestoreWrites } from '../library/_store.js'
import { eq, iso, type ServiceDb } from './service-db.js'

/**
 * LibraryStore over ServiceDb. Reads are owner-filtered service-role selects (re-validated, so a
 * corrupt row is skipped rather than served); every write is one `library_apply` call, which
 * checks app_owner and refuses ids owned by anyone else before writing, all in one transaction.
 */

interface LibraryWrites {
  creatures?: CreatureRecordV1[]
  party?: PartyCharacterV1[]
  prepared?: PreparedEncounterV1[]
  settings?: AppSettingsV1
  deleteParty?: string[]
  deletePrepared?: string[]
}

function parseRows<T>(rows: unknown[], parse: (row: unknown) => T | null): T[] {
  const out: T[] = []
  for (const r of rows) {
    const v = parse(r)
    if (v) out.push(v)
  }
  return out
}

const creatureFrom = (r: unknown): CreatureRecordV1 | null => {
  const row = r as Record<string, unknown>
  const parsed = CreatureRecordV1.safeParse({
    id: row.id,
    definition: row.definition,
    ...(typeof row.private_source_text === 'string'
      ? { privateSourceText: row.private_source_text }
      : {}),
    deletedAt: row.deleted_at ? iso(row.deleted_at) : null,
    createdAt: iso(row.created_at),
    updatedAt: iso(row.updated_at),
  })
  return parsed.success ? parsed.data : null
}

const partyFrom = (r: unknown): PartyCharacterV1 | null => {
  const row = r as Record<string, unknown>
  const parsed = PartyCharacterV1.safeParse({
    id: row.id,
    characterName: row.character_name,
    ...(typeof row.player_name === 'string' && row.player_name
      ? { playerName: row.player_name }
      : {}),
    createdAt: iso(row.created_at),
    updatedAt: iso(row.updated_at),
  })
  return parsed.success ? parsed.data : null
}

const preparedFrom = (r: unknown): PreparedEncounterV1 | null => {
  const parsed = PreparedEncounterV1.safeParse((r as Record<string, unknown>).data)
  return parsed.success ? parsed.data : null
}

const CREATURE_COLUMNS = 'id,definition,private_source_text,deleted_at,created_at,updated_at'
const PARTY_COLUMNS = 'id,character_name,player_name,created_at,updated_at'

export class ServiceLibraryStore implements LibraryStore {
  constructor(private readonly db: ServiceDb) {}

  private async apply(ownerId: string, writes: LibraryWrites) {
    const r = (await this.db.rpc('library_apply', {
      p_owner_id: ownerId,
      p_writes: writes,
    })) as { ok?: unknown; deletedParty?: unknown; deletedPrepared?: unknown } | null
    if (r?.ok !== true) throw new Error('Library write was refused.')
    return {
      deletedParty: Number(r.deletedParty ?? 0),
      deletedPrepared: Number(r.deletedPrepared ?? 0),
    }
  }

  async isOwner(userId: string): Promise<boolean> {
    const rows = await this.db.select('app_owner', { user_id: eq(userId), select: 'user_id' })
    return rows.length > 0
  }

  async listCreatures(ownerId: string) {
    const rows = await this.db.select('creatures', {
      owner_id: eq(ownerId),
      select: CREATURE_COLUMNS,
      order: 'created_at.asc',
    })
    return parseRows(rows, creatureFrom)
  }

  async getCreature(ownerId: string, id: string) {
    const rows = await this.db.select('creatures', {
      id: eq(id),
      owner_id: eq(ownerId),
      select: CREATURE_COLUMNS,
    })
    return rows[0] ? creatureFrom(rows[0]) : null
  }

  async putCreature(ownerId: string, record: CreatureRecordV1) {
    await this.apply(ownerId, { creatures: [record] })
  }

  async listParty(ownerId: string) {
    const rows = await this.db.select('party_characters', {
      owner_id: eq(ownerId),
      select: PARTY_COLUMNS,
      order: 'created_at.asc',
    })
    return parseRows(rows, partyFrom)
  }

  async putParty(ownerId: string, record: PartyCharacterV1) {
    await this.apply(ownerId, { party: [record] })
  }

  async deleteParty(ownerId: string, id: string) {
    return (await this.apply(ownerId, { deleteParty: [id] })).deletedParty > 0
  }

  async listPrepared(ownerId: string) {
    const rows = await this.db.select('prepared_encounters', {
      owner_id: eq(ownerId),
      select: 'data',
      order: 'created_at.asc',
    })
    return parseRows(rows, preparedFrom)
  }

  async getPrepared(ownerId: string, id: string) {
    const rows = await this.db.select('prepared_encounters', {
      id: eq(id),
      owner_id: eq(ownerId),
      select: 'data',
    })
    return rows[0] ? preparedFrom(rows[0]) : null
  }

  async putPrepared(ownerId: string, encounter: PreparedEncounterV1) {
    await this.apply(ownerId, { prepared: [encounter] })
  }

  async deletePrepared(ownerId: string, id: string) {
    return (await this.apply(ownerId, { deletePrepared: [id] })).deletedPrepared > 0
  }

  async getSettings(ownerId: string) {
    const rows = await this.db.select('app_settings', {
      owner_id: eq(ownerId),
      select: 'settings',
    })
    const parsed = AppSettingsV1.safeParse(rows[0]?.settings)
    return parsed.success ? parsed.data : null
  }

  async putSettings(ownerId: string, settings: AppSettingsV1) {
    await this.apply(ownerId, { settings })
  }

  async applyRestore(ownerId: string, writes: RestoreWrites) {
    await this.apply(ownerId, {
      creatures: writes.creatures,
      party: writes.party,
      prepared: writes.preparedEncounters,
      ...(writes.settings ? { settings: writes.settings } : {}),
    })
  }
}
