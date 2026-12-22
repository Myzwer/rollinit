import { FIXTURE_STATES } from '@/fixtures'

export type PreviewScenarioName = keyof typeof FIXTURE_STATES

/** DEV-ONLY: every canonical fixture state can be previewed with `/live/:id?fixture=<name>`. */
export const PREVIEW_SCENARIOS = Object.keys(FIXTURE_STATES) as PreviewScenarioName[]

export const isPreviewScenario = (name: unknown): name is PreviewScenarioName =>
  typeof name === 'string' && Object.hasOwn(FIXTURE_STATES, name)
