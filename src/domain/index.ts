/** Public surface of the combat engine (pure; safe to import from server and client code). */
export { reduce } from './reducer'
export type { EngineContext } from './engine-context'
export { createLobbyState, type LobbyInputs, type LobbyResult } from './lobby'
export { buildProjections, buildPublicProjection, buildSeatProjections } from './projection'
export { isSlotActive, nextActiveSlot, sortSlots } from './order'
export {
  abilityAvailability,
  reactionAvailable,
  resourceRow,
  unusedCoreAbilities,
  type AbilityAvailability,
} from './selectors'
export { encounterStats, type EncounterStats } from './stats'
export { computeEffective, defenseProfile, groupComponents } from './damage-math'
export { unresolvedCount } from './lifecycle'
export { legendaryEligible, villainEligible } from './turns'
export type * from './contract'
