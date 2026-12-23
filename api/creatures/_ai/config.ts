import {
  PROVIDER_FACTORIES,
  type CreatureExtractionProvider,
  type ProviderFactory,
} from './provider.js'

/** Hard per-import bounds. Cost is bounded by size and attempts, never by retrying until success. */
export interface ImporterLimits {
  maxSourceChars: number
  /** Total provider calls per import: 1 extraction + at most this many - 1 repairs. */
  maxAttempts: number
  timeoutMs: number
}

export const DEFAULT_IMPORTER_LIMITS: ImporterLimits = {
  maxSourceChars: 30_000,
  maxAttempts: 2,
  timeoutMs: 60_000,
}

export type ImporterStatus =
  | { status: 'unconfigured'; reason: 'no_provider' | 'unknown_provider' | 'missing_key' }
  | { status: 'ready'; provider: CreatureExtractionProvider; limits: ImporterLimits }

/**
 * Resolve the server-side importer from env (IMPORTER_PROVIDER, IMPORTER_API_KEY). The key is
 * read server-side only, never returned, logged or sent to the browser.
 */
export function resolveImporter(
  env: Readonly<Record<string, string | undefined>>,
  factories: Readonly<Record<string, ProviderFactory>> = PROVIDER_FACTORIES,
  limits: ImporterLimits = DEFAULT_IMPORTER_LIMITS,
): ImporterStatus {
  const providerId = env.IMPORTER_PROVIDER?.trim()
  if (!providerId) return { status: 'unconfigured', reason: 'no_provider' }
  const factory = Object.hasOwn(factories, providerId) ? factories[providerId] : undefined
  if (!factory) return { status: 'unconfigured', reason: 'unknown_provider' }
  const key = env.IMPORTER_API_KEY?.trim()
  if (!key) return { status: 'unconfigured', reason: 'missing_key' }
  return { status: 'ready', provider: factory(key), limits }
}
