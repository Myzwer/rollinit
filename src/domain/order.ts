import type { InitiativeSlot, LiveStateV1 } from '../schemas/live-state.js'

/** Whether a slot can take a turn: participants always can; creature slots need a live member. */
export function isSlotActive(state: LiveStateV1, slot: InitiativeSlot): boolean {
  if (slot.kind === 'participant') return true
  return slot.creatureIds.some((id) => {
    const c = state.creatures.find((x) => x.id === id)
    return c !== undefined && c.defeat !== 'confirmed'
  })
}

/**
 * The slot that will take the turn after `slotId` (cyclic, skipping all-defeated groups).
 * Returns null when there is no other active slot. Used for the truthful on-deck status.
 */
export function nextActiveSlot(state: LiveStateV1, slotId: string): InitiativeSlot | null {
  const idx = state.slots.findIndex((s) => s.id === slotId)
  if (idx === -1) return null
  for (let step = 1; step <= state.slots.length; step++) {
    const candidate = state.slots[(idx + step) % state.slots.length]
    if (candidate && candidate.id !== slotId && isSlotActive(state, candidate)) return candidate
  }
  return null
}

/**
 * Default turn order: initiative descending, then tiebreak ascending, then original position.
 * (Documented default; the DM can always override totals and tiebreaks.)
 */
export function sortSlots(slots: readonly InitiativeSlot[]): InitiativeSlot[] {
  return slots
    .map((slot, index) => ({ slot, index }))
    .sort((a, b) => {
      const ai = a.slot.initiative ?? -Infinity
      const bi = b.slot.initiative ?? -Infinity
      if (ai !== bi) return bi - ai
      if (a.slot.tiebreak !== b.slot.tiebreak) return a.slot.tiebreak - b.slot.tiebreak
      return a.index - b.index
    })
    .map((x) => x.slot)
}
