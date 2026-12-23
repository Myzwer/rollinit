import { z } from 'zod'
import { Uuid, shortText } from '../../src/schemas/common.js'
import { makeError, type ApiError } from '../../src/schemas/errors.js'
import {
  EXPORT_FORMAT,
  ExportEnvelopeV1,
  ImportConflictPolicy,
  type ImportPlan,
} from '../../src/schemas/export.js'
import { AppSettingsV1, DEFAULT_APP_SETTINGS } from '../../src/schemas/features.js'
import {
  formatZodIssues,
  validateCreatureImport,
  type ImportIssue,
} from '../../src/schemas/import.js'
import {
  CreatureRecordV1,
  PreparedEncounterV1,
  type PartyCharacterV1,
} from '../../src/schemas/library.js'
import { planRestore } from './_restore.js'
import type { LibraryStore } from './_store.js'

/**
 * Owner-only library operations behind one validated RPC-style body `{ op, input }`.
 * Creature saves always go through the shared `validateCreatureImport`, the same pipeline used
 * by the external JSON import and the optional AI importer; invalid input is never saved.
 */

const PrivateSourceText = z.string().max(60000)

export const LibraryRequest = z.discriminatedUnion('op', [
  z.strictObject({ op: z.literal('creatures.list') }),
  z.strictObject({
    op: z.literal('creatures.import'),
    /** JSON text or an already-parsed object; validated by the shared import pipeline. */
    source: z.unknown(),
    privateSourceText: PrivateSourceText.optional(),
  }),
  z.strictObject({
    op: z.literal('creatures.update'),
    id: Uuid,
    definition: z.unknown(),
    /** Full replacement, like `LibraryAdapter.saveCreature`: absent clears the private source. */
    privateSourceText: PrivateSourceText.optional(),
  }),
  z.strictObject({ op: z.literal('creatures.delete'), id: Uuid }),
  z.strictObject({ op: z.literal('party.list') }),
  z.strictObject({
    op: z.literal('party.save'),
    id: Uuid.optional(),
    characterName: shortText,
    playerName: z.string().trim().max(120).optional(),
  }),
  z.strictObject({ op: z.literal('party.delete'), id: Uuid }),
  z.strictObject({ op: z.literal('prepared.list') }),
  z.strictObject({ op: z.literal('prepared.save'), encounter: z.unknown() }),
  z.strictObject({ op: z.literal('prepared.delete'), id: Uuid }),
  z.strictObject({ op: z.literal('settings.get') }),
  z.strictObject({ op: z.literal('settings.save'), settings: z.unknown() }),
  z.strictObject({ op: z.literal('export') }),
  z.strictObject({
    op: z.literal('restore.plan'),
    envelope: z.unknown(),
    policy: ImportConflictPolicy,
  }),
  z.strictObject({
    op: z.literal('restore.apply'),
    envelope: z.unknown(),
    policy: ImportConflictPolicy,
  }),
])
export type LibraryRequest = z.infer<typeof LibraryRequest>

export type LibraryResult = { ok: true; value: unknown } | { ok: false; error: ApiError }

export interface LibraryDeps {
  store: LibraryStore
  now(): string
  newId(): string
}

const okv = (value: unknown): LibraryResult => ({ ok: true, value })
const invalid = (message: string, issues?: ImportIssue[]): LibraryResult => ({
  ok: false,
  error: makeError('invalid_command', message, issues ? { issues: issues.slice(0, 20) } : {}),
})
const notFound = (): LibraryResult => ({
  ok: false,
  error: makeError('target_not_found', 'That record does not exist.'),
})

function validateEnvelope(raw: unknown): { ok: true; envelope: ExportEnvelopeV1 } | LibraryResult {
  if (
    typeof raw !== 'object' ||
    raw === null ||
    (raw as { format?: unknown }).format !== EXPORT_FORMAT
  ) {
    return invalid('This is not a Rollinit backup.')
  }
  if ((raw as { schemaVersion?: unknown }).schemaVersion !== 1) {
    return invalid('Unsupported backup version. This app restores version 1.')
  }
  const parsed = ExportEnvelopeV1.safeParse(raw)
  if (!parsed.success) return invalid('The backup is not valid.', formatZodIssues(parsed.error))
  return { ok: true, envelope: parsed.data }
}

async function existingIds(deps: LibraryDeps, ownerId: string) {
  const [creatures, party, prepared] = await Promise.all([
    deps.store.listCreatures(ownerId),
    deps.store.listParty(ownerId),
    deps.store.listPrepared(ownerId),
  ])
  return {
    creatures: new Set(creatures.map((c) => c.id)),
    party: new Set(party.map((p) => p.id)),
    prepared: new Set(prepared.map((p) => p.id)),
  }
}

export async function runLibraryOp(
  deps: LibraryDeps,
  ownerId: string,
  req: LibraryRequest,
): Promise<LibraryResult> {
  const { store } = deps
  switch (req.op) {
    case 'creatures.list': {
      const all = await store.listCreatures(ownerId)
      return okv(all.filter((c) => c.deletedAt === null))
    }
    case 'creatures.import': {
      const v = validateCreatureImport(req.source)
      if (!v.ok) return invalid('The creature JSON is not valid. Nothing was saved.', v.errors)
      const now = deps.now()
      const record = CreatureRecordV1.parse({
        id: deps.newId(),
        definition: v.creature,
        ...(req.privateSourceText ? { privateSourceText: req.privateSourceText } : {}),
        deletedAt: null,
        createdAt: now,
        updatedAt: now,
      })
      await store.putCreature(ownerId, record)
      return okv(record)
    }
    case 'creatures.update': {
      const current = await store.getCreature(ownerId, req.id)
      if (!current || current.deletedAt !== null) return notFound()
      const v = validateCreatureImport(req.definition)
      if (!v.ok) return invalid('The creature is not valid. Nothing was saved.', v.errors)
      const next: CreatureRecordV1 = {
        id: current.id,
        definition: v.creature,
        ...(req.privateSourceText ? { privateSourceText: req.privateSourceText } : {}),
        deletedAt: null,
        createdAt: current.createdAt,
        updatedAt: deps.now(),
      }
      await store.putCreature(ownerId, CreatureRecordV1.parse(next))
      return okv(next)
    }
    case 'creatures.delete': {
      const current = await store.getCreature(ownerId, req.id)
      if (!current || current.deletedAt !== null) return notFound()
      // Soft delete: prepared encounters hold their own snapshot and are never modified.
      await store.putCreature(ownerId, { ...current, deletedAt: deps.now() })
      return okv(null)
    }
    case 'party.list':
      return okv(await store.listParty(ownerId))
    case 'party.save': {
      const now = deps.now()
      const all = await store.listParty(ownerId)
      const prior = req.id ? all.find((p) => p.id === req.id) : undefined
      if (req.id && !prior) return notFound()
      const rec: PartyCharacterV1 = {
        id: prior?.id ?? deps.newId(),
        characterName: req.characterName,
        ...(req.playerName ? { playerName: req.playerName } : {}),
        createdAt: prior?.createdAt ?? now,
        updatedAt: now,
      }
      await store.putParty(ownerId, rec)
      return okv(rec)
    }
    case 'party.delete':
      return (await store.deleteParty(ownerId, req.id)) ? okv(null) : notFound()
    case 'prepared.list':
      return okv(await store.listPrepared(ownerId))
    case 'prepared.save': {
      const parsed = PreparedEncounterV1.safeParse(req.encounter)
      if (!parsed.success) {
        return invalid(
          'The encounter is not valid. Nothing was saved.',
          formatZodIssues(parsed.error),
        )
      }
      const existing = (await store.listPrepared(ownerId)).find((p) => p.id === parsed.data.id)
      const now = deps.now()
      const saved: PreparedEncounterV1 = {
        ...parsed.data,
        createdAt: existing?.createdAt ?? parsed.data.createdAt,
        updatedAt: now,
      }
      await store.putPrepared(ownerId, saved)
      return okv(saved)
    }
    case 'prepared.delete':
      return (await store.deletePrepared(ownerId, req.id)) ? okv(null) : notFound()
    case 'settings.get':
      return okv((await store.getSettings(ownerId)) ?? DEFAULT_APP_SETTINGS)
    case 'settings.save': {
      const parsed = AppSettingsV1.safeParse(req.settings)
      if (!parsed.success) return invalid('Settings are not valid.', formatZodIssues(parsed.error))
      await store.putSettings(ownerId, parsed.data)
      return okv(parsed.data)
    }
    case 'export': {
      const [settings, creatures, party, prepared] = await Promise.all([
        store.getSettings(ownerId),
        store.listCreatures(ownerId),
        store.listParty(ownerId),
        store.listPrepared(ownerId),
      ])
      const envelope = ExportEnvelopeV1.parse({
        format: EXPORT_FORMAT,
        schemaVersion: 1,
        exportedAt: deps.now(),
        settings: settings ?? DEFAULT_APP_SETTINGS,
        creatures: creatures.filter((c) => c.deletedAt === null),
        party,
        preparedEncounters: prepared,
      })
      return okv(envelope)
    }
    case 'restore.plan':
    case 'restore.apply': {
      const v = validateEnvelope(req.envelope)
      if (!('envelope' in v)) return v
      const { plan, writes } = planRestore(
        v.envelope,
        await existingIds(deps, ownerId),
        req.policy,
        { newId: deps.newId, now: deps.now() },
      )
      if (req.op === 'restore.apply') await store.applyRestore(ownerId, writes)
      return okv(plan satisfies ImportPlan)
    }
  }
}
