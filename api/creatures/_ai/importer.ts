import type { CreatureDefinitionV1 } from '../../../src/schemas/creature.js'
import { validateCreatureImport, type ImportIssue } from '../../../src/schemas/import.js'
import type { ImporterLimits } from './config.js'
import type { CreatureExtractionProvider, ExtractionUsage } from './provider.js'

export type AiImportOutcome =
  | { ok: true; creature: CreatureDefinitionV1; attempts: number; usage: ExtractionUsage | null }
  | {
      ok: false
      reason: 'source_too_large' | 'empty_source' | 'invalid_output' | 'provider_error'
      errors: ImportIssue[]
      attempts: number
      usage: ExtractionUsage | null
    }

function addUsage(
  a: ExtractionUsage | null,
  b: ExtractionUsage | undefined,
): ExtractionUsage | null {
  if (!b) return a
  return {
    inputTokens: (a?.inputTokens ?? 0) + b.inputTokens,
    outputTokens: (a?.outputTokens ?? 0) + b.outputTokens,
  }
}

/**
 * Extraction with bounded attempts. The provider's text is validated by the shared import
 * pipeline exactly like a pasted JSON import; a failure gets at most one repair attempt with
 * the validator's errors, then stops. Nothing is saved here.
 */
export async function runAiExtraction(input: {
  provider: CreatureExtractionProvider
  limits: ImporterLimits
  instructions: string
  sourceText: string
}): Promise<AiImportOutcome> {
  const { provider, limits, instructions } = input
  const sourceText = input.sourceText.trim()
  let usage: ExtractionUsage | null = null
  if (!sourceText) {
    return {
      ok: false,
      reason: 'empty_source',
      errors: [{ path: '', message: 'Paste the stat block text first.' }],
      attempts: 0,
      usage,
    }
  }
  if (sourceText.length > limits.maxSourceChars) {
    return {
      ok: false,
      reason: 'source_too_large',
      errors: [
        {
          path: '',
          message: `Source text is too long (limit ${limits.maxSourceChars} characters).`,
        },
      ],
      attempts: 0,
      usage,
    }
  }

  let repair: { previousOutput: string; errors: ImportIssue[] } | undefined
  let attempts = 0
  let lastErrors: ImportIssue[] = []
  while (attempts < limits.maxAttempts) {
    attempts++
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), limits.timeoutMs)
    let outputText: string
    try {
      const res = await provider.extract(
        { instructions, sourceText, ...(repair ? { repair } : {}) },
        controller.signal,
      )
      usage = addUsage(usage, res.usage)
      outputText = res.outputText
    } catch {
      return {
        ok: false,
        reason: 'provider_error',
        errors: [
          {
            path: '',
            message:
              'The AI importer did not respond. Nothing was saved. You can use Import JSON instead.',
          },
        ],
        attempts,
        usage,
      }
    } finally {
      clearTimeout(timer)
    }
    const v = validateCreatureImport(outputText)
    if (v.ok) return { ok: true, creature: v.creature, attempts, usage }
    lastErrors = v.errors
    repair = { previousOutput: outputText.slice(0, 200_000), errors: v.errors }
  }
  return { ok: false, reason: 'invalid_output', errors: lastErrors, attempts, usage }
}
