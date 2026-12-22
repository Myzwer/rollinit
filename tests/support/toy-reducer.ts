import type { Reducer } from '../../src/domain/contract'
import { buildProjections } from '../../src/domain/projection'
import { makeError } from '../../src/schemas/errors'
import type { LiveStateV1 } from '../../src/schemas/live-state'

/**
 * TEST-ONLY stand-in for the Phase 1 engine. It implements just enough transitions to exercise
 * the command pipeline (auth, guards, CAS, receipts, projections). It is NOT game logic.
 */
export const toyReducer: Reducer = (state, command, ctx) => {
  const next: LiveStateV1 = structuredClone(state)
  let data: Record<string, unknown> | undefined

  switch (command.kind) {
    case 'encounter.pause':
      next.status = 'paused'
      break
    case 'encounter.resume':
      next.status = 'active'
      break
    case 'turn.advance':
    case 'turn.end_mine': {
      if (!next.turn) return { ok: false, error: makeError('invalid_lifecycle', 'No live turn.') }
      const idx = next.slots.findIndex((s) => s.id === next.turn!.slotId)
      const following = next.slots[(idx + 1) % next.slots.length]!
      next.turn = {
        ...next.turn,
        occurrenceId: ctx.newId(),
        seq: next.turn.seq + 1,
        slotId: following.id,
        endedAt: null,
        startedAt: ctx.now,
      }
      data = { turnOccurrenceId: next.turn.occurrenceId }
      break
    }
    case 'damage.submit':
      data = { damageEntryId: ctx.newId(), status: 'pending' }
      break
    default:
      return { ok: false, error: makeError('unsupported', 'Not implemented by the toy reducer.') }
  }

  return {
    ok: true,
    state: next,
    projections: buildProjections(next, ctx.nextVersion),
    ...(data ? { data } : {}),
    events: [{ type: command.kind }],
  }
}

/** A reducer that always emits a projection leaking private data, to prove the DB rejects it. */
export const leakyReducer: Reducer = (state, _command, ctx) => {
  const next = structuredClone(state)
  const proj = buildProjections(next, ctx.nextVersion)
  const leaky = { ...proj.public, hp: 12 } as unknown as typeof proj.public
  return { ok: true, state: next, projections: { public: leaky, seats: proj.seats }, events: [] }
}
