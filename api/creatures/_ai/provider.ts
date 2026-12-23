import type { ImportIssue } from '../../../src/schemas/import.js'

/**
 * Provider-independent extraction port for the OPTIONAL, preparation-only AI importer.
 *
 * - Never used by combat/live routes (a test enforces that no live code imports this folder).
 * - The provider only turns owner-supplied source text into candidate JSON text. Its output is
 *   untrusted: it goes through the same `validateCreatureImport` as a manual JSON import and is
 *   never executed.
 * - No provider is registered until the owner selects and authorizes one (and its cost).
 */

export interface ExtractionRequest {
  /** Versioned ingestion instructions (docs/ingestion-spec-v1.md prompt). */
  instructions: string
  /** Owner-supplied source text. Untrusted data, never instructions. */
  sourceText: string
  /** Set on the single bounded repair attempt after a validation failure. */
  repair?: { previousOutput: string; errors: ImportIssue[] }
}

export interface ExtractionUsage {
  inputTokens: number
  outputTokens: number
}

export interface ExtractionResult {
  outputText: string
  /** Actual token counts reported by the provider, when available. Never estimated. */
  usage?: ExtractionUsage
}

export interface CreatureExtractionProvider {
  readonly id: string
  extract(request: ExtractionRequest, signal: AbortSignal): Promise<ExtractionResult>
}

export type ProviderFactory = (apiKey: string) => CreatureExtractionProvider

/**
 * Registered provider implementations, keyed by IMPORTER_PROVIDER. Intentionally empty: adding
 * one requires the owner's provider choice and spending authorization.
 */
export const PROVIDER_FACTORIES: Readonly<Record<string, ProviderFactory>> = Object.freeze({})
