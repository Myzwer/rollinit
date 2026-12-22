import { buildProjections } from '../domain/projection'
import {
  skirmishCompleted,
  skirmishConcentrationCheck,
  skirmishDefeatFlagged,
  skirmishLobby,
  skirmishPaused,
  skirmishPendingDamage,
  skirmishRound1,
  skirmishRound2,
  soloLegendaryInterlude,
  soloCreatureTurn,
  soloVillainInterlude,
} from './states'

/**
 * Committed versions used by the fixtures (the encounter version at which each state exists).
 * Projections are derived with the reference allowlist projector so they can never drift from
 * the states; the leak tests then assert what they do and do not contain.
 */
export const FIXTURE_VERSIONS = {
  skirmishLobby: 3,
  skirmishRound1: 12,
  skirmishPaused: 13,
  skirmishRound2: 31,
  skirmishPendingDamage: 37,
  skirmishCompleted: 58,
  soloLegendaryInterlude: 22,
  soloVillainInterlude: 23,
  skirmishConcentrationCheck: 32,
  skirmishDefeatFlagged: 32,
  soloCreatureTurn: 24,
} as const

export const FIXTURE_PROJECTIONS = {
  skirmishLobby: buildProjections(skirmishLobby, FIXTURE_VERSIONS.skirmishLobby),
  skirmishRound1: buildProjections(skirmishRound1, FIXTURE_VERSIONS.skirmishRound1),
  skirmishPaused: buildProjections(skirmishPaused, FIXTURE_VERSIONS.skirmishPaused),
  skirmishRound2: buildProjections(skirmishRound2, FIXTURE_VERSIONS.skirmishRound2),
  skirmishPendingDamage: buildProjections(
    skirmishPendingDamage,
    FIXTURE_VERSIONS.skirmishPendingDamage,
  ),
  skirmishCompleted: buildProjections(skirmishCompleted, FIXTURE_VERSIONS.skirmishCompleted, {
    nameChangeCount: 2,
  }),
  soloLegendaryInterlude: buildProjections(
    soloLegendaryInterlude,
    FIXTURE_VERSIONS.soloLegendaryInterlude,
  ),
  soloVillainInterlude: buildProjections(
    soloVillainInterlude,
    FIXTURE_VERSIONS.soloVillainInterlude,
  ),
  skirmishConcentrationCheck: buildProjections(
    skirmishConcentrationCheck,
    FIXTURE_VERSIONS.skirmishConcentrationCheck,
  ),
  skirmishDefeatFlagged: buildProjections(
    skirmishDefeatFlagged,
    FIXTURE_VERSIONS.skirmishDefeatFlagged,
  ),
  soloCreatureTurn: buildProjections(soloCreatureTurn, FIXTURE_VERSIONS.soloCreatureTurn),
} as const
