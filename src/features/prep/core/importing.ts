import type { CreatureDefinitionV1 } from '@/schemas/creature'
import { validateCreatureImport, type CreatureImportResult } from '@/schemas/import'

/**
 * Client side of the creature import pipeline. Validation is the shared
 * `validateCreatureImport`; this module only normalizes pasted text and derives the
 * "needs your attention" summary shown after an automatic save.
 */

/**
 * Chat assistants often wrap JSON in a single markdown fence. Strip exactly one surrounding
 * fence; anything else is passed through unchanged and must be valid JSON.
 */
export function stripCodeFence(text: string): string {
  const trimmed = text.trim()
  const m = /^```[a-zA-Z0-9_-]*\s*\n([\s\S]*?)\n?```$/.exec(trimmed)
  return m ? m[1]!.trim() : trimmed
}

export function parseCreatureText(text: string): CreatureImportResult {
  if (!text.trim()) {
    return { ok: false, errors: [{ path: '', message: 'Paste or upload creature JSON first.' }] }
  }
  return validateCreatureImport(stripCodeFence(text))
}

export interface AttentionItem {
  kind: 'flag' | 'manual' | 'unknown_defense' | 'conditional_defense'
  text: string
}

/**
 * Items the DM may want to glance at after import. Informational only: nothing here blocks
 * saving, and nothing is automated for these items.
 */
export function importAttention(def: CreatureDefinitionV1): AttentionItem[] {
  const out: AttentionItem[] = []
  for (const f of def.flags ?? []) out.push({ kind: 'flag', text: f.message })
  for (const a of def.abilities) {
    if (a.manualAdjudication) {
      out.push({ kind: 'manual', text: `${a.name}: ${a.manualAdjudication.reason}` })
    }
  }
  const sets = [
    ['Resistances', def.defenses.resistances],
    ['Immunities', def.defenses.immunities],
    ['Vulnerabilities', def.defenses.vulnerabilities],
  ] as const
  for (const [label, set] of sets) {
    if (set.status === 'unknown') {
      out.push({
        kind: 'unknown_defense',
        text: `${label} not listed in the source: damage applies normally and is marked for the DM.`,
      })
    }
  }
  for (const c of def.defenses.conditional ?? []) {
    out.push({ kind: 'conditional_defense', text: `DM decides when it applies: ${c.text}` })
  }
  return out
}

/** Only internal builder paths may be used as a post-import return target (no open redirects). */
export function safeBuilderReturn(value: unknown): string | null {
  if (typeof value !== 'string') return null
  if (value === '/encounters/new') return value
  return /^\/encounters\/[0-9a-f-]{36}\/edit$/i.test(value) ? value : null
}
