import { CreatureIntelPatch, type CreatureIntelV1 } from '@/schemas/collab'
import type { DamageType } from '@/schemas/common'
import type { z } from 'zod'

/**
 * Shared player guesses about a creature. These are opinions, never authoritative data: the
 * engine does not read, verify or reset them, and they may be completely wrong.
 */

export type IntelPatch = z.infer<typeof CreatureIntelPatch>
export type TriState = CreatureIntelV1['believedBloodied']
export type TypeGuess = NonNullable<CreatureIntelV1['damageTypeGuesses'][DamageType]>

export interface IntelDraft {
  suspectedAc: string
  suspectedRange: string
  guessedHp: string
  believedBloodied: TriState
  believedReactionUsed: TriState
  damageTypeGuesses: Partial<Record<DamageType, TypeGuess>>
  observedTraits: string
}

export const TEXT_FIELDS = ['suspectedAc', 'suspectedRange', 'guessedHp', 'observedTraits'] as const
export type IntelTextField = (typeof TEXT_FIELDS)[number]

export function draftFromIntel(intel: CreatureIntelV1 | undefined): IntelDraft {
  return {
    suspectedAc: intel?.suspectedAc ?? '',
    suspectedRange: intel?.suspectedRange ?? '',
    guessedHp: intel?.guessedHp ?? '',
    believedBloodied: intel?.believedBloodied ?? 'unknown',
    believedReactionUsed: intel?.believedReactionUsed ?? 'unknown',
    damageTypeGuesses: { ...(intel?.damageTypeGuesses ?? {}) },
    observedTraits: intel?.observedTraits ?? '',
  }
}

/** Patch for one text field: empty text clears it (null), unchanged text yields no patch. */
export function textPatch(
  intel: CreatureIntelV1 | undefined,
  field: IntelTextField,
  value: string,
): IntelPatch | null {
  const next = value.trim()
  const prior = (intel?.[field] ?? '').trim()
  if (next === prior) return null
  return validPatch({ [field]: next === '' ? null : next })
}

/** Damage-type guesses are sent as the full map so a stale overwrite cannot drop other types. */
export function typeGuessPatch(
  intel: CreatureIntelV1 | undefined,
  type: DamageType,
  guess: TypeGuess,
): IntelPatch | null {
  const current = { ...(intel?.damageTypeGuesses ?? {}) }
  if ((current[type] ?? 'unknown') === guess) return null
  if (guess === 'unknown') delete current[type]
  else current[type] = guess
  return validPatch({ damageTypeGuesses: current })
}

export function triStatePatch(
  intel: CreatureIntelV1 | undefined,
  field: 'believedBloodied' | 'believedReactionUsed',
  value: TriState,
): IntelPatch | null {
  if ((intel?.[field] ?? 'unknown') === value) return null
  return validPatch({ [field]: value })
}

function validPatch(patch: unknown): IntelPatch | null {
  const parsed = CreatureIntelPatch.safeParse(patch)
  return parsed.success ? parsed.data : null
}

export const TRI_STATE_LABELS: Record<TriState, string> = {
  unknown: 'Unknown',
  yes: 'Yes',
  no: 'No',
}

export const TYPE_GUESS_LABELS: Record<TypeGuess, string> = {
  unknown: 'Unknown',
  normal: 'Normal',
  resistant: 'Resistant',
  immune: 'Immune',
  vulnerable: 'Vulnerable',
}
