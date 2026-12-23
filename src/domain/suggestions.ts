import type { LiveStateV1, TurnState } from '../schemas/live-state.js'

/**
 * Turn-boundary lifecycle of player action suggestions (stored as collaboration rows, so the
 * server applies these transitions atomically with the mechanical commit):
 *
 *  - when the recipient's turn starts, pending suggestions for that round are delivered (and any
 *    older pending ones, whose turn was skipped, expire);
 *  - when the recipient's turn ends, everything up to that round expires;
 *  - when the encounter finishes, every open suggestion expires.
 *
 * Pure: derived from the previous and next state only. A manual turn selection counts as the
 * selected participant's turn starting (and the interrupted turn ending).
 */

export interface SuggestionTransitions {
  expire: { participantId: string; throughRound: number }[]
  deliver: { participantId: string; round: number }[]
  expireAll: boolean
}

function participantOf(state: LiveStateV1, turn: TurnState | null): string | null {
  if (!turn) return null
  const slot = state.slots.find((s) => s.id === turn.slotId)
  return slot?.kind === 'participant' && slot.participantId ? slot.participantId : null
}

export function suggestionTransitions(
  prev: LiveStateV1,
  next: LiveStateV1,
): SuggestionTransitions | null {
  const out: SuggestionTransitions = { expire: [], deliver: [], expireAll: false }

  if (next.status === 'completed' || next.status === 'abandoned') {
    if (prev.status === next.status) return null
    out.expireAll = true
    return out
  }

  const before = prev.turn
  const after = next.turn
  const newTurn = after !== null && after.occurrenceId !== before?.occurrenceId

  const ended = participantOf(prev, before)
  if (before && ended) {
    const endedNow =
      before.endedAt === null && after?.occurrenceId === before.occurrenceId
        ? after.endedAt !== null
        : newTurn
    if (endedNow) out.expire.push({ participantId: ended, throughRound: before.round })
  }

  const started = newTurn ? participantOf(next, after) : null
  if (after && started) out.deliver.push({ participantId: started, round: after.round })

  return out.expire.length || out.deliver.length ? out : null
}
