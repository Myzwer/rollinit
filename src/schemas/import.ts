import type { z } from 'zod'
import { CreatureDefinitionV1 } from './creature.js'

/**
 * Shared validation pipeline for creature imports. The external JSON path and the optional
 * preparation-only AI importer BOTH end here. Invalid input is never partially saved; errors
 * are short, actionable, path-addressed messages (no stack traces).
 */

export const SUPPORTED_CREATURE_SCHEMA_VERSIONS = [1] as const
export const MAX_IMPORT_BYTES = 512 * 1024

export interface ImportIssue {
  /** Dotted/indexed path, e.g. "abilities[2].cost.resourceId". Empty string = whole document. */
  path: string
  message: string
}

export type CreatureImportResult =
  { ok: true; creature: CreatureDefinitionV1 } | { ok: false; errors: ImportIssue[] }

function formatPath(path: ReadonlyArray<PropertyKey>): string {
  return path.reduce<string>((acc, seg) => {
    if (typeof seg === 'number') return `${acc}[${seg}]`
    const s = String(seg)
    return acc === '' ? s : `${acc}.${s}`
  }, '')
}

export function formatZodIssues(error: z.ZodError, limit = 20): ImportIssue[] {
  const out: ImportIssue[] = []
  for (const issue of error.issues) {
    let message = issue.message
    if (issue.code === 'unrecognized_keys') {
      message = `Unrecognized field(s): ${issue.keys.map((k) => `"${k}"`).join(', ')}.`
    }
    out.push({ path: formatPath(issue.path), message })
    if (out.length >= limit) break
  }
  return out
}

/** Validate an already-parsed object or a JSON string as a creature definition. */
export function validateCreatureImport(input: unknown): CreatureImportResult {
  let value: unknown = input
  if (typeof input === 'string') {
    if (new TextEncoder().encode(input).length > MAX_IMPORT_BYTES) {
      return { ok: false, errors: [{ path: '', message: 'Import is too large (limit 512 KB).' }] }
    }
    try {
      value = JSON.parse(input)
    } catch (e) {
      const detail = e instanceof Error ? e.message : 'unknown parse error'
      return { ok: false, errors: [{ path: '', message: `Not valid JSON: ${detail}` }] }
    }
  }

  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return { ok: false, errors: [{ path: '', message: 'Expected a single creature JSON object.' }] }
  }

  const version = (value as Record<string, unknown>).schemaVersion
  if (!(SUPPORTED_CREATURE_SCHEMA_VERSIONS as readonly unknown[]).includes(version)) {
    return {
      ok: false,
      errors: [
        {
          path: 'schemaVersion',
          message: `Unsupported or missing schemaVersion (${JSON.stringify(version) ?? 'missing'}). This app supports: ${SUPPORTED_CREATURE_SCHEMA_VERSIONS.join(', ')}.`,
        },
      ],
    }
  }

  const parsed = CreatureDefinitionV1.safeParse(value)
  if (parsed.success) return { ok: true, creature: parsed.data }
  return { ok: false, errors: formatZodIssues(parsed.error) }
}
