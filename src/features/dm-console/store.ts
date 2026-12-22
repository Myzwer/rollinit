import { defineStore } from 'pinia'
import { ref } from 'vue'
import type { LiveStateV1 } from '@/schemas/live-state'
import {
  initialInspection,
  onSnapshot,
  select as selectInspection,
  setMode as setInspectionMode,
  step as stepInspection,
  type InspectionState,
  type Selection,
  type StatsMode,
} from './model/inspection'

export type WorkspaceTab = 'stats' | 'damage'

export interface Feedback {
  id: number
  tone: 'info' | 'error'
  text: string
  retry?: () => void
}

/**
 * DM console UI-local state (single writer: the dm-console feature). Server data is NEVER
 * copied here; it is read from the snapshot store and derived with pure functions.
 */
export const useDmConsoleStore = defineStore('dm-console', () => {
  const inspection = ref<InspectionState>(initialInspection())
  const tab = ref<WorkspaceTab>('stats')
  const overridesOpen = ref(false)
  const helpOpen = ref(false)
  const feedback = ref<Feedback | null>(null)
  const busy = ref<Record<string, boolean>>({})
  /** Prefills the DM "Report damage" form when opened from a creature header. */
  const damageTargetId = ref<string | null>(null)
  /** Urgent prompts the DM closed without deciding; they stay in the attention list. */
  const snoozedPromptIds = ref<string[]>([])
  /** Creature whose defeat-confirmation dialog is open. */
  const defeatCreatureId = ref<string | null>(null)
  let feedbackSeq = 0

  function sync(state: LiveStateV1) {
    inspection.value = onSnapshot(inspection.value, state)
  }
  function select(selection: Selection) {
    inspection.value = selectInspection(inspection.value, selection)
  }
  function setMode(mode: StatsMode) {
    inspection.value = setInspectionMode(inspection.value, mode)
  }
  function step(order: string[], delta: 1 | -1) {
    inspection.value = stepInspection(inspection.value, order, delta)
  }
  function notify(tone: Feedback['tone'], text: string, retry?: () => void) {
    feedback.value = { id: ++feedbackSeq, tone, text, ...(retry ? { retry } : {}) }
  }
  function clearFeedback() {
    feedback.value = null
  }
  function reset() {
    inspection.value = initialInspection()
    tab.value = 'stats'
    overridesOpen.value = false
    helpOpen.value = false
    feedback.value = null
    busy.value = {}
    damageTargetId.value = null
    snoozedPromptIds.value = []
    defeatCreatureId.value = null
  }
  function snooze(promptId: string) {
    if (!snoozedPromptIds.value.includes(promptId)) snoozedPromptIds.value.push(promptId)
  }
  function unsnooze(promptId: string) {
    snoozedPromptIds.value = snoozedPromptIds.value.filter((id) => id !== promptId)
  }
  function reportDamageFor(creatureId: string) {
    damageTargetId.value = creatureId
    overridesOpen.value = false
    tab.value = 'damage'
  }

  return {
    inspection,
    tab,
    overridesOpen,
    helpOpen,
    feedback,
    busy,
    damageTargetId,
    snoozedPromptIds,
    defeatCreatureId,
    snooze,
    unsnooze,
    reportDamageFor,
    sync,
    select,
    setMode,
    step,
    notify,
    clearFeedback,
    reset,
  }
})
