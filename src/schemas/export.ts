import { z } from 'zod'
import { IsoTimestamp } from './common.js'
import { AppSettingsV1 } from './features.js'
import { CreatureRecordV1, PartyCharacterV1, PreparedEncounterV1 } from './library.js'

/**
 * Owner-run backup/export of persistent preparation data. Independent of the hosted service.
 * Contains NO credentials, NO auth identifiers, NO completed-encounter history, NO collab data.
 * Import is validated and never overwrites silently (see ImportConflictPolicy).
 */
export const EXPORT_FORMAT = 'rollinit-export' as const

export const ExportEnvelopeV1 = z.strictObject({
  format: z.literal(EXPORT_FORMAT),
  schemaVersion: z.literal(1),
  exportedAt: IsoTimestamp,
  settings: AppSettingsV1,
  creatures: z.array(CreatureRecordV1).max(5000),
  party: z.array(PartyCharacterV1).max(200),
  preparedEncounters: z.array(PreparedEncounterV1).max(2000),
})
export type ExportEnvelopeV1 = z.infer<typeof ExportEnvelopeV1>

/** Conflict behaviour when an imported id already exists. Default is the safe one: skip. */
export const ImportConflictPolicy = z.enum(['skip', 'replace', 'import_as_copy'])
export type ImportConflictPolicy = z.infer<typeof ImportConflictPolicy>
export const DEFAULT_IMPORT_CONFLICT_POLICY: ImportConflictPolicy = 'skip'

/** Dry-run plan returned before anything is written, so nothing is overwritten by accident. */
export const ImportPlan = z.strictObject({
  create: z.int().min(0),
  skip: z.int().min(0),
  replace: z.int().min(0),
  conflicts: z
    .array(
      z.strictObject({
        type: z.enum(['creature', 'party', 'encounter']),
        id: z.uuid(),
        name: z.string().max(120),
      }),
    )
    .max(10000),
})
export type ImportPlan = z.infer<typeof ImportPlan>
