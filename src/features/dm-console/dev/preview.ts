import { createMockAdapters } from '@/lib/adapters/mock'
import { setAdapters } from '@/lib/adapters/registry'
import { ok } from '@/lib/adapters/types'
import { DmSnapshot } from '@/schemas/contracts'
import { PREVIEW_SCENARIOS } from './scenarios'

/**
 * DEV-ONLY: `/live/:id?fixture=<name>` swaps in mock adapters serving that scenario so each DM
 * console state can be reviewed in a browser. Inert in production builds and whenever real
 * adapters are configured. Derived states are re-validated with the strict DmSnapshot schema.
 */
export function installFixturePreview(name: unknown): boolean {
  if (!import.meta.env.DEV || import.meta.env.VITE_ADAPTERS === 'supabase') return false
  if (typeof name !== 'string' || !Object.hasOwn(PREVIEW_SCENARIOS, name)) return false
  const scenario = PREVIEW_SCENARIOS[name]!
  const mock = createMockAdapters({ role: 'dm', scenario: scenario.base })
  const derive = scenario.derive
  if (derive) {
    const fetchBase = mock.adapters.snapshots.fetch
    mock.adapters.snapshots.fetch = async (id) => {
      const res = await fetchBase(id)
      if (!res.ok || res.value.role !== 'dm') return res
      return ok(DmSnapshot.parse({ ...res.value, state: derive() }))
    }
  }
  setAdapters(mock.adapters)
  return true
}
