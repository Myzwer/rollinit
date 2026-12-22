import type { Ability } from '@/schemas/creature'
import type { CreatureInstance, LiveStateV1, TurnState } from '@/schemas/live-state'
import { abilityAvailability, type Availability } from './abilities'

/**
 * Between-turn opportunity (legendary / villain). The engine opens it; the DM uses one option or
 * skips. The app never chooses an action; recommended villain order is advisory only.
 */

export interface InterludeOption {
  creature: CreatureInstance
  ability: Ability
  availability: Availability
  recommended: boolean
}

export interface InterludeView {
  kind: 'legendary' | 'villain'
  title: string
  options: InterludeOption[]
}

export function buildInterlude(state: LiveStateV1): InterludeView | null {
  const il = state.interlude
  if (!il) return null
  const options: InterludeOption[] = []
  for (const id of il.eligibleCreatureIds) {
    const creature = state.creatures.find((c) => c.id === id)
    const def = creature ? state.definitions[creature.definitionKey] : undefined
    if (!creature || !def) continue
    const villain = def.resources.find((r) => r.kind === 'villain_actions')
    const firstUnused =
      villain?.kind === 'villain_actions'
        ? (villain.recommendedOrder ?? villain.actionAbilityIds).find((aid) => {
            const rs = creature.resources[villain.id]
            return !(rs?.kind === 'villain_actions' && rs.usedAbilityIds.includes(aid))
          })
        : undefined
    for (const ability of def.abilities) {
      if (ability.actionType !== il.kind) continue
      options.push({
        creature,
        ability,
        availability: abilityAvailability(state, def, creature, ability),
        recommended: il.kind === 'villain' && ability.id === firstUnused,
      })
    }
  }
  return {
    kind: il.kind,
    title: il.kind === 'legendary' ? 'Legendary action opportunity' : 'Villain action opportunity',
    options,
  }
}

/** Elapsed active time of a turn, excluding paused intervals. Derived locally, never stored. */
export function turnElapsedMs(turn: TurnState, now: number): number {
  const start = Date.parse(turn.startedAt)
  const end = turn.endedAt
    ? Date.parse(turn.endedAt)
    : turn.pausedAt
      ? Date.parse(turn.pausedAt)
      : now
  return Math.max(0, end - start - turn.accumulatedPauseMs)
}

export function formatElapsed(ms: number): string {
  const total = Math.floor(ms / 1000)
  const h = Math.floor(total / 3600)
  const m = Math.floor((total % 3600) / 60)
  const s = total % 60
  const mm = h > 0 ? String(m).padStart(2, '0') : String(m)
  return `${h > 0 ? `${h}:` : ''}${mm}:${String(s).padStart(2, '0')}`
}
