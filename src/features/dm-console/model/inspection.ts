import type { LiveStateV1 } from '@/schemas/live-state'

/**
 * Inspection is independent of the active turn. Selecting a combatant never changes initiative.
 *
 * Rules (WORKFLOWS.md "DM everyday interface"):
 *  - On a turn transition into a DM creature's turn: inspect it, Offense view.
 *  - On a transition into a PC's turn: keep the last inspected creature, Defense view; if there is
 *    none, pick the first visible, undefeated enemy (then any DM creature); else nothing (prompt).
 *  - A manual selection or view choice lasts until the next turn transition.
 */

export type StatsMode = 'offense' | 'defense' | 'full'

export type Selection =
  { kind: 'creature'; id: string } | { kind: 'participant'; id: string } | null

export interface InspectionState {
  selection: Selection
  mode: StatsMode
  /** Last creature the DM looked at (survives PC selections). */
  lastCreatureId: string | null
  /** Occurrence the auto-rules last reacted to. */
  seenOccurrenceId: string | null
  /** True once the DM chose a selection or view manually during this occurrence. */
  manual: boolean
}

export const initialInspection = (): InspectionState => ({
  selection: null,
  mode: 'offense',
  lastCreatureId: null,
  seenOccurrenceId: null,
  manual: false,
})

const exists = (state: LiveStateV1, id: string | null) =>
  id !== null && state.creatures.some((c) => c.id === id)

function fallbackCreature(state: LiveStateV1): string | null {
  const live = state.creatures.filter((c) => c.defeat !== 'confirmed')
  const pick =
    live.find((c) => c.allegiance === 'enemy' && c.visibility === 'visible') ??
    live.find((c) => c.allegiance === 'enemy') ??
    live[0] ??
    state.creatures[0]
  return pick?.id ?? null
}

/** Apply the auto-inspection rules when the authoritative turn occurrence changes. */
export function onSnapshot(prev: InspectionState, state: LiveStateV1): InspectionState {
  // A removed creature cannot stay selected.
  let next = prev
  if (next.selection?.kind === 'creature' && !exists(state, next.selection.id)) {
    next = { ...next, selection: null }
  }
  if (next.lastCreatureId && !exists(state, next.lastCreatureId)) {
    next = { ...next, lastCreatureId: null }
  }

  const turn = state.turn
  if (state.status === 'lobby' || !turn) {
    if (!next.selection) {
      const id = fallbackCreature(state)
      if (id) next = { ...next, selection: { kind: 'creature', id }, lastCreatureId: id }
    }
    return next
  }
  if (turn.occurrenceId === next.seenOccurrenceId) return next

  const slot = state.slots.find((s) => s.id === turn.slotId)
  if (slot?.kind === 'creatures') {
    const id =
      slot.creatureIds.find(
        (cid) => state.creatures.find((c) => c.id === cid)?.defeat === 'none',
      ) ?? slot.creatureIds[0]
    if (id) {
      return {
        selection: { kind: 'creature', id },
        mode: 'offense',
        lastCreatureId: id,
        seenOccurrenceId: turn.occurrenceId,
        manual: false,
      }
    }
  }
  const keep = exists(state, next.lastCreatureId) ? next.lastCreatureId : fallbackCreature(state)
  return {
    selection: keep ? { kind: 'creature', id: keep } : null,
    mode: 'defense',
    lastCreatureId: keep,
    seenOccurrenceId: turn.occurrenceId,
    manual: false,
  }
}

export function select(prev: InspectionState, selection: Selection): InspectionState {
  return {
    ...prev,
    selection,
    lastCreatureId: selection?.kind === 'creature' ? selection.id : prev.lastCreatureId,
    manual: true,
  }
}

export function setMode(prev: InspectionState, mode: StatsMode): InspectionState {
  return { ...prev, mode, manual: true }
}

/** Step through creatures in sidebar order (keyboard J/K). */
export function step(prev: InspectionState, order: string[], delta: 1 | -1): InspectionState {
  if (order.length === 0) return prev
  const current = prev.selection?.kind === 'creature' ? order.indexOf(prev.selection.id) : -1
  const base = current === -1 ? (delta === 1 ? -1 : 0) : current
  const id = order[(base + delta + order.length) % order.length]!
  return select(prev, { kind: 'creature', id })
}
