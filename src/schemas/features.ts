import { z } from 'zod'
import { boundedInt } from './common.js'

/**
 * Feature toggles. Defaults live here so every consumer (server, DM UI, player UI, tests)
 * agrees. P3/experimental features must be removable without breaking mechanics or layout.
 * Changing a default is a contract change.
 */
export const FeatureToggles = z.strictObject({
  /** Player shared intel/nicknames/journals. Unlocks once the round first reaches `collaborationUnlockRound` (sticky). */
  collaboration: z.boolean(),
  /** First round in which collaboration unlocks for players (damage is available in round 1). */
  collaborationUnlockRound: boundedInt(1, 20),
  /** Experimental PC-to-PC action suggestions (P3). */
  suggestions: z.boolean(),
  /** Victory recap (P3). */
  recap: z.boolean(),
  /** "Make Your Mark" optional DM award (P3). */
  makeYourMark: z.boolean(),
  /** Player elapsed-turn timer: shows time since authoritative turn start. Never a countdown. */
  playerTimer: z.enum(['elapsed', 'off']),
  /** Stream Deck/webhook command entry. Off until the owner configures a scoped secret. */
  streamDeck: z.boolean(),
})
export type FeatureToggles = z.infer<typeof FeatureToggles>

export const DEFAULT_FEATURE_TOGGLES: FeatureToggles = {
  collaboration: true,
  collaborationUnlockRound: 2,
  suggestions: true,
  recap: true,
  makeYourMark: true,
  playerTimer: 'elapsed',
  streamDeck: false,
}

/** Persistent owner settings (exported/imported with the library). No secrets, ever. */
export const AppSettingsV1 = z.strictObject({
  schemaVersion: z.literal(1),
  defaultFeatures: FeatureToggles,
  /** Optional preparation-only AI importer; disabled unless the owner authorizes a provider. */
  aiImporter: z.strictObject({ enabled: z.boolean() }),
})
export type AppSettingsV1 = z.infer<typeof AppSettingsV1>

export const DEFAULT_APP_SETTINGS: AppSettingsV1 = {
  schemaVersion: 1,
  defaultFeatures: DEFAULT_FEATURE_TOGGLES,
  aiImporter: { enabled: false },
}
