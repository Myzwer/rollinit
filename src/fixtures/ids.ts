/**
 * Deterministic, valid UUIDv4-shaped ids for synthetic fixtures. NEVER used in production code.
 * Namespaces keep ids readable in diffs. No real users, players or characters appear here.
 */
const hex = (n: number, width: number) => n.toString(16).padStart(width, '0')

export const NS = {
  encounter: 1,
  participant: 2,
  slot: 3,
  creature: 4,
  definition: 5,
  prompt: 6,
  ledger: 7,
  command: 8,
  occurrence: 9,
  library: 10,
  party: 11,
  misc: 12,
  user: 13,
  preparedEntry: 14,
  preparedInstance: 15,
} as const

export const fid = (ns: number, n: number): string =>
  `00000000-0000-4000-8000-${hex(ns, 4)}${hex(n, 8)}`

/** Public (player-facing) combatant ids: opaque, non-sequential-looking, 12-32 url-safe chars. */
export const PUBLIC_IDS = {
  raider1: 'c_Qx7Lm2Vt9KpA',
  raider2: 'c_Hn4Zr8Wb1EsD',
  raider3: 'c_Tj6Yc3Ud5GfM',
  hound: 'c_Bk9Pe2Xa7RvL',
  mage: 'c_Wd5Nf8Sg3HqJ',
  shade: 'c_Zm1Ct6Ly4OuK',
  reinforcement: 'c_Ra3Vh7Ib9TwE',
  colossus: 'c_Ue8Jo2Qx5NyP',
} as const

export const T0 = Date.parse('2026-12-22T20:00:00Z')
/** ISO instant `seconds` after the fixture epoch. */
export const at = (seconds: number): string =>
  new Date(T0 + seconds * 1000).toISOString().replace('.000Z', 'Z')
