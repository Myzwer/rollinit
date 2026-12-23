import { COMMAND_META, type Command } from '../schemas/commands.js'
import { CommandError, makeError } from '../schemas/errors.js'
import { LiveStateV1 } from '../schemas/live-state.js'
import { abilityMarkUsed, abilityUndoUse, concentrationSet, resourceSet } from './abilities.js'
import type { Reducer, ReducerOutcome } from './contract.js'
import { damageCorrect, damageResolve, damageSubmit, damageVoid, hpAdjust } from './damage.js'
import { createEnv, emit, fail, type Env } from './engine-context.js'
import {
  combatBegin,
  initiativeSet,
  initiativeSubmit,
  participantAddTemporary,
} from './initiative.js'
import {
  awardSet,
  creatureConfirmDefeat,
  creatureRestore,
  encounterAbandon,
  encounterEnd,
  featuresSet,
  promptDefer,
  promptDismiss,
  promptResolve,
} from './lifecycle.js'
import { buildProjections } from './projection.js'
import {
  creatureAdd,
  creatureDuplicate,
  creatureRemove,
  creatureSetPublicLabel,
  creatureSetVisibility,
  slotRegroup,
} from './roster.js'
import {
  interludeResolve,
  pause,
  resume,
  roundSet,
  turnAdvance,
  turnEndMine,
  turnSelect,
} from './turns.js'

/**
 * The pure engine reducer: (state, command, trusted context) -> next state + projections.
 *
 * Deterministic: no clock, network, randomness or AI. Works on a deep copy so a rejected command
 * leaves the input untouched. Role/lifecycle/turn-guard rules are re-checked here (defense in
 * depth behind the server pipeline), and every result is re-validated against the strict
 * LiveStateV1 schema before projections are built.
 */

function checkGuard(state: LiveStateV1, command: Command): void {
  const guard = COMMAND_META[command.kind].turnGuard
  if (guard === 'none') return
  const expected =
    'expectedTurnOccurrenceId' in command ? command.expectedTurnOccurrenceId : undefined
  if (expected === undefined) {
    if (guard === 'required') fail('invalid_command', 'Missing turn reference.')
    return
  }
  if (state.turn?.occurrenceId !== expected) {
    fail('stale_turn_occurrence', 'The turn already moved on.')
  }
}

function dispatch(state: LiveStateV1, env: Env, command: Command): void {
  switch (command.kind) {
    case 'initiative.submit':
      return initiativeSubmit(state, env, command)
    case 'initiative.set':
      return initiativeSet(state, env, command)
    case 'participant.add_temporary':
      return participantAddTemporary(state, env, command)
    case 'combat.begin':
      return combatBegin(state, env)
    case 'turn.advance':
      return turnAdvance(state, env)
    case 'turn.end_mine':
      return turnEndMine(state, env)
    case 'turn.select':
      return turnSelect(state, env, command)
    case 'round.set':
      return roundSet(state, env, command)
    case 'interlude.resolve':
      return interludeResolve(state, env, command)
    case 'damage.submit':
      return damageSubmit(state, env, command)
    case 'damage.resolve':
      return damageResolve(state, env, command)
    case 'damage.void':
      return damageVoid(state, env, command)
    case 'damage.correct':
      return damageCorrect(state, env, command)
    case 'hp.adjust':
      return hpAdjust(state, env, command)
    case 'ability.mark_used':
      return abilityMarkUsed(state, env, command)
    case 'ability.undo_use':
      return abilityUndoUse(state, env, command)
    case 'resource.set':
      return resourceSet(state, env, command)
    case 'concentration.set':
      return concentrationSet(state, env, command)
    case 'creature.confirm_defeat':
      return creatureConfirmDefeat(state, env, command)
    case 'creature.restore':
      return creatureRestore(state, env, command)
    case 'prompt.resolve':
      return promptResolve(state, env, command)
    case 'prompt.defer':
      return promptDefer(state, env, command)
    case 'prompt.dismiss':
      return promptDismiss(state, env, command)
    case 'creature.set_visibility':
      return creatureSetVisibility(state, env, command)
    case 'creature.set_public_label':
      return creatureSetPublicLabel(state, env, command)
    case 'creature.add':
      return creatureAdd(state, env, command)
    case 'creature.duplicate':
      return creatureDuplicate(state, env, command)
    case 'creature.remove':
      return creatureRemove(state, env, command)
    case 'slot.regroup':
      return slotRegroup(state, env, command)
    case 'encounter.pause':
      return pause(state, env)
    case 'encounter.resume':
      return resume(state, env)
    case 'encounter.end':
      return encounterEnd(state, env, command)
    case 'encounter.abandon':
      return encounterAbandon(state, env)
    case 'award.set':
      return awardSet(state, env, command)
    case 'features.set':
      return featuresSet(state, env, command)
    default:
      fail('unsupported', 'That command is not handled by the combat engine.')
  }
}

/** Invariants maintained after every command. */
function finalize(state: LiveStateV1, env: Env): void {
  // Sticky collaboration unlock: set once the round first reaches the unlock round, never cleared.
  if (
    state.status !== 'lobby' &&
    state.collaborationUnlockedAt === null &&
    state.round >= state.features.collaborationUnlockRound
  ) {
    state.collaborationUnlockedAt = env.now
    emit(env, 'collaboration.unlocked', { round: state.round })
  }
}

export const reduce: Reducer = (state, command, ctx): ReducerOutcome => {
  try {
    const meta = COMMAND_META[command.kind]
    if (meta.commit !== 'cas') {
      fail('unsupported', 'That command is not handled by the combat engine.')
    }
    if (!(meta.actors as readonly string[]).includes(ctx.actor.role)) {
      fail('forbidden', 'You cannot do that.')
    }
    if (!(meta.lifecycle as readonly string[]).includes(state.status)) {
      fail('invalid_lifecycle', 'That is not available right now.')
    }
    checkGuard(state, command)

    const draft = structuredClone(state)
    const env = createEnv(ctx)
    dispatch(draft, env, command)
    finalize(draft, env)

    const checked = LiveStateV1.safeParse(draft)
    if (!checked.success) {
      return { ok: false, error: makeError('internal', 'The engine produced an invalid state.') }
    }
    return {
      ok: true,
      state: checked.data,
      projections: buildProjections(checked.data, ctx.nextVersion, {
        nameChangeCount: ctx.collab?.nameChangeCount ?? null,
      }),
      ...(env.data ? { data: env.data } : {}),
      events: env.events,
    }
  } catch (e) {
    if (e instanceof CommandError) return { ok: false, error: e.error }
    return { ok: false, error: makeError('internal', 'Something went wrong.') }
  }
}
