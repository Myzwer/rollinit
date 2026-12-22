import { computed, ref, type Ref } from 'vue'
import type { DmSnapshot } from '@/schemas/contracts'
import type { Ability } from '@/schemas/creature'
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
  const state = computed(() => snapshot.value?.state ?? null)

  /**
   * The engine decides when to remind: the first Next Turn with a meaningful unused bonus action
   * opens an end_turn_reminder prompt instead of advancing; the next Next Turn continues. This
   * only displays the open prompt for the current turn ("Back to turn" hides it locally).
   */
  const dismissedReminderId = ref<string | null>(null)
  const reminder = computed<{ abilities: Ability[]; creatureLabel: string } | null>(() => {
    const s = state.value
    const turn = s?.turn
    if (!s || !turn) return null
    const prompt = s.prompts.find(
      (p) =>
        p.kind === 'end_turn_reminder' &&
        (p.status === 'open' || p.status === 'deferred') &&
        p.round === turn.round &&
        p.createdAt >= turn.startedAt,
    )
    if (!prompt || prompt.kind !== 'end_turn_reminder' || prompt.id === dismissedReminderId.value)
      return null
    const c = s.creatures.find((x) => x.id === prompt.creatureId)
    const def = c ? s.definitions[c.definitionKey] : undefined
    if (!c || !def) return null
    const ids = new Set(prompt.unusedAbilityIds)
    return { abilities: def.abilities.filter((a) => ids.has(a.id)), creatureLabel: c.dmLabel }
  })
  function dismissReminder() {
    const s = state.value
    const open = s?.prompts.find(
      (p) => p.kind === 'end_turn_reminder' && (p.status === 'open' || p.status === 'deferred'),
    )
    dismissedReminderId.value = open?.id ?? null
  }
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
    void run(
      'turn.advance',
      { kind: 'turn.advance', expectedTurnOccurrenceId: turn.occurrenceId },
      'Next turn',
    )
  }

  /** Next Turn; the engine may answer with an end-of-turn reminder instead of advancing. */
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
    dismissReminder,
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
