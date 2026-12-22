import { computed, ref, type Ref } from 'vue'
import type { DmSnapshot } from '@/schemas/contracts'
import type { Ability } from '@/schemas/creature'
import { forgottenBonusActions } from '../model/abilities'
import { buildInterlude } from '../model/interlude'
import { useDmCommands } from './useDmCommands'
import { useDmConsoleStore } from '../store'

/**
 * Next Turn / interlude / pause handling shared by the visible controls, keyboard shortcuts and
 * (through hotkeys) Stream Deck. Every path sends the same guarded command with the expected
 * turn occurrence, so a double press or a stale device can never advance twice.
 */
export function useTurnControl(snapshot: Ref<DmSnapshot | null>) {
  const { run, isBusy, blockedReason } = useDmCommands()
  const store = useDmConsoleStore()
  const reminder = ref<{ abilities: Ability[]; creatureLabel: string } | null>(null)

  const state = computed(() => snapshot.value?.state ?? null)
  const interlude = computed(() => (state.value ? buildInterlude(state.value) : null))

  const nextDisabledReason = computed(() => {
    const s = state.value
    if (blockedReason.value) return blockedReason.value
    if (!s) return 'Loading…'
    if (s.status === 'paused') return 'Paused: resume to continue.'
    if (s.status !== 'active') return 'The encounter is not running.'
    if (!s.turn) return 'No active turn.'
    return undefined
  })

  function advance() {
    const turn = state.value?.turn
    if (!turn) return
    reminder.value = null
    void run(
      'turn.advance',
      { kind: 'turn.advance', expectedTurnOccurrenceId: turn.occurrenceId },
      'Next turn',
    )
  }

  /** Next Turn with the end-of-turn reminder for meaningful unused bonus actions. */
  function requestNext() {
    const s = state.value
    if (nextDisabledReason.value || !s?.turn) {
      if (nextDisabledReason.value) store.notify('error', `Next turn: ${nextDisabledReason.value}`)
      return
    }
    if (s.interlude) {
      store.notify('error', 'Use or skip the between-turn opportunity first.')
      return
    }
    const slot = s.slots.find((x) => x.id === s.turn!.slotId)
    if (slot?.kind === 'creatures' && s.turn.endedAt === null) {
      for (const id of slot.creatureIds) {
        const c = s.creatures.find((x) => x.id === id)
        const def = c ? s.definitions[c.definitionKey] : undefined
        if (!c || !def) continue
        const unused = forgottenBonusActions(s, def, c)
        if (unused.length) {
          reminder.value = { abilities: unused, creatureLabel: c.dmLabel }
          return
        }
      }
    }
    advance()
  }

  function resolveInterlude(
    action: { kind: 'skip' } | { kind: 'use'; creatureId: string; abilityId: string },
  ) {
    const turn = state.value?.turn
    if (!turn) return
    void run(
      'interlude',
      { kind: 'interlude.resolve', expectedTurnOccurrenceId: turn.occurrenceId, action },
      action.kind === 'skip' ? 'Opportunity skipped' : 'Opportunity used',
    )
  }

  function togglePause() {
    const s = state.value
    if (!s) return
    if (s.status === 'active')
      void run('lifecycle', { kind: 'encounter.pause' }, 'Encounter paused')
    else if (s.status === 'paused')
      void run('lifecycle', { kind: 'encounter.resume' }, 'Encounter resumed')
  }

  return {
    interlude,
    reminder,
    nextDisabledReason,
    requestNext,
    advance,
    resolveInterlude,
    togglePause,
    advancing: computed(() => isBusy('turn.advance')),
    interludeBusy: computed(() => isBusy('interlude')),
    lifecycleBusy: computed(() => isBusy('lifecycle')),
  }
}
