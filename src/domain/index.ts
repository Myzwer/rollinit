/** Public surface of the combat engine (pure; safe to import from server and client code). */
export { reduce } from './reducer.js'
export { createLobbyState, type LobbyInputs, type LobbyResult } from './lobby.js'
export { buildProjections, buildPublicProjection, buildSeatProjections } from './projection.js'
export { isSlotActive, nextActiveSlot, sortSlots } from './order.js'
export {
  abilityAvailability,
  reactionAvailable,
  resourceRow,
  unusedCoreAbilities,
  type AbilityAvailability,
} from './selectors.js'
export { encounterStats, type EncounterStats } from './stats.js'
export { computeEffective, defenseProfile, groupComponents } from './damage-math.js'
export { unresolvedCount } from './lifecycle.js'
export { legendaryEligible, villainEligible } from './turns.js'
export type * from './contract.js'
