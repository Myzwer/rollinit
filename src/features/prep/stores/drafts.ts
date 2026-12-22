import { defineStore } from 'pinia'
import { ref } from 'vue'
import type { EncounterDraft } from '../core/builder'

/**
 * UI-local encounter-builder drafts, keyed by "new" or the prepared encounter id. Kept for the
 * whole app session so leaving the builder (e.g. to import a creature) never loses work.
 * Only the builder writes here.
 */
export const NEW_DRAFT_KEY = 'new'

interface DraftEntry {
  draft: EncounterDraft
  dirty: boolean
}

export const usePrepDraftStore = defineStore('prep-drafts', () => {
  const entries = ref<Record<string, DraftEntry>>({})

  function get(key: string): DraftEntry | null {
    return entries.value[key] ?? null
  }
  /** A local edit: marks the draft as having unsaved changes. */
  function update(key: string, draft: EncounterDraft) {
    entries.value[key] = { draft, dirty: true }
  }
  /** Loaded from or saved to the server: clean. */
  function load(key: string, draft: EncounterDraft) {
    entries.value[key] = { draft, dirty: false }
  }
  function discard(key: string) {
    delete entries.value[key]
  }
  return { entries, get, update, load, discard }
})
