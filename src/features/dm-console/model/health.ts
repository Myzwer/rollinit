import type { CreatureInstance } from '@/schemas/live-state'

export type HealthState = 'healthy' | 'bloodied' | 'zero' | 'defeated'

export interface HealthSummary {
  current: number
  max: number
  temp: number
  /** 0..1 for the health bar; display only. */
  ratio: number
  state: HealthState
  label: string
}

const LABELS: Record<HealthState, string> = {
  healthy: 'Healthy',
  bloodied: 'Bloodied',
  zero: '0 HP: confirm defeat',
  defeated: 'Defeated',
}

export function healthOf(creature: CreatureInstance): HealthSummary {
  const { current, max, temp } = creature.hp
  let state: HealthState = 'healthy'
  if (creature.defeat === 'confirmed') state = 'defeated'
  else if (creature.defeat === 'flagged' || current === 0) state = 'zero'
  else if (current <= max / 2) state = 'bloodied'
  return {
    current,
    max,
    temp,
    ratio: max > 0 ? Math.max(0, Math.min(1, current / max)) : 0,
    state,
    label: LABELS[state],
  }
}
