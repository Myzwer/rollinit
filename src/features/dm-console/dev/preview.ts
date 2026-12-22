import { createMockAdapters } from '@/lib/adapters/mock'
import { setAdapters } from '@/lib/adapters/registry'
import { isPreviewScenario } from './scenarios'

/**
 * DEV-ONLY: `/live/:id?fixture=<name>` swaps in mock adapters serving that canonical fixture so
 * each DM console state can be reviewed in a browser. Inert in production builds and whenever
 * real adapters are configured.
 */
export function installFixturePreview(name: unknown): boolean {
  if (!import.meta.env.DEV || import.meta.env.VITE_ADAPTERS === 'supabase') return false
  if (!isPreviewScenario(name)) return false
  setAdapters(createMockAdapters({ role: 'dm', scenario: name }).adapters)
  return true
}
