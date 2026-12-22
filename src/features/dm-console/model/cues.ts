import type { CreatureDefinitionV1 } from '@/schemas/creature'
import type { TriggerEvent } from '@/schemas/mechanics'

/**
 * Quiet reference cues authored on the creature (show_cue / prompt_adjudication triggers). They
 * describe WHEN a cue applies; the app never detects unobservable table events itself.
 */

export interface CueView {
  id: string
  when: string
  text: string
  priority: 'passive' | 'contextual' | 'prompt'
}

export function describeEvent(e: TriggerEvent): string {
  switch (e.type) {
    case 'encounter_start':
      return 'Encounter start'
    case 'round_start':
      return 'Round start'
    case 'creature_turn_start':
      return 'Start of its turn'
    case 'creature_turn_end':
      return 'End of its turn'
    case 'opposing_turn_end':
      return 'After an opposing turn'
    case 'damage_received':
      return `Takes ${e.damageType ? `${e.damageType} ` : ''}damage${e.minimumEffective && e.minimumEffective > 1 ? ` (${e.minimumEffective}+)` : ''}`
    case 'health_threshold':
      return e.threshold.kind === 'bloodied' ? 'Bloodied' : `At ${e.threshold.value}% HP`
    case 'zero_hp':
      return 'At 0 HP'
    case 'ability_used':
      return 'After using an ability'
    case 'concentration_ended':
      return 'Concentration ends'
    case 'initiative_count':
      return `Initiative count ${e.count}`
  }
}

export function cueViews(def: CreatureDefinitionV1): CueView[] {
  return def.triggers.flatMap((t): CueView[] => {
    const op = t.operation
    if (op.kind === 'show_cue')
      return [{ id: t.id, when: describeEvent(t.event), text: op.text, priority: op.priority }]
    if (op.kind === 'prompt_adjudication')
      return [{ id: t.id, when: describeEvent(t.event), text: op.text, priority: 'prompt' }]
    return []
  })
}
