import { ExportEnvelopeV1, type ImportConflictPolicy } from '@/schemas/export'
import { formatZodIssues, type ImportIssue } from '@/schemas/import'

/**
 * Client-side handling of owner backups. The server re-validates and plans the restore; this
 * only gives immediate, readable feedback before anything is sent.
 */

/** Matches the server request limit (kept under the Vercel Hobby body limit). */
export const MAX_BACKUP_BYTES = 4 * 1024 * 1024

export type BackupParseResult =
  { ok: true; envelope: ExportEnvelopeV1 } | { ok: false; errors: ImportIssue[] }

export function parseBackupText(text: string): BackupParseResult {
  if (new TextEncoder().encode(text).length > MAX_BACKUP_BYTES) {
    return { ok: false, errors: [{ path: '', message: 'Backup file is too large (limit 4 MB).' }] }
  }
  let value: unknown
  try {
    value = JSON.parse(text)
  } catch {
    return { ok: false, errors: [{ path: '', message: 'This file is not valid JSON.' }] }
  }
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return { ok: false, errors: [{ path: '', message: 'This is not a Rollinit backup file.' }] }
  }
  const v = value as Record<string, unknown>
  if (v.format !== 'rollinit-export') {
    return {
      ok: false,
      errors: [{ path: 'format', message: 'This is not a Rollinit backup file.' }],
    }
  }
  if (v.schemaVersion !== 1) {
    return {
      ok: false,
      errors: [
        {
          path: 'schemaVersion',
          message: `Unsupported backup version (${JSON.stringify(v.schemaVersion) ?? 'missing'}). This app restores version 1.`,
        },
      ],
    }
  }
  const parsed = ExportEnvelopeV1.safeParse(value)
  if (!parsed.success) return { ok: false, errors: formatZodIssues(parsed.error) }
  return { ok: true, envelope: parsed.data }
}

export function backupFilename(exportedAt: string): string {
  return `rollinit-backup-${exportedAt.slice(0, 10)}.json`
}

export function envelopeCounts(e: ExportEnvelopeV1) {
  return {
    creatures: e.creatures.length,
    party: e.party.length,
    preparedEncounters: e.preparedEncounters.length,
  }
}

export const POLICY_TEXT: Record<ImportConflictPolicy, { label: string; detail: string }> = {
  skip: {
    label: 'Keep existing (skip conflicts)',
    detail: 'Records that already exist are left untouched. Settings are not changed.',
  },
  replace: {
    label: 'Replace existing',
    detail: 'Records with the same id are overwritten by the backup, and settings are restored.',
  },
  import_as_copy: {
    label: 'Import conflicts as copies',
    detail: 'Conflicting records are added as new copies. Settings are not changed.',
  },
}
