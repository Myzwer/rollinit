import type { Adapters } from './types'

/**
 * Process-wide adapter registry. `main.ts` registers the production adapters (integration lead);
 * tests and Storybook-style pages register the mocks. Pinia stores and components read through
 * `useAdapters()` so no feature imports fetch/Supabase code directly.
 */
let current: Adapters | null = null

export function setAdapters(adapters: Adapters): void {
  current = adapters
}

export function useAdapters(): Adapters {
  if (!current) {
    throw new Error(
      'Adapters are not registered. Call setAdapters() at startup (or in test setup).',
    )
  }
  return current
}

export function resetAdapters(): void {
  current = null
}
