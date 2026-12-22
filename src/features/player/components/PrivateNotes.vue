<script setup lang="ts">
import { computed, onBeforeUnmount, ref, useId, watch } from 'vue'
import { useConnectionStore } from '@/lib/stores/connection'
import BaseButton from '@/lib/ui/BaseButton.vue'
import { NOTE_MAX } from '@/schemas/collab'
import type { PlayerSnapshot } from '@/schemas/contracts'
import { sendPlayerCommand } from '../composables/usePlayerCommand'

/**
 * Private preparation notes. Only the owning seat can read them (enforced server-side; the
 * player snapshot carries the caller's own note only). Saves are debounced, never per keystroke.
 */
const props = defineProps<{ snapshot: PlayerSnapshot }>()

const SAVE_DELAY_MS = 1500
const id = useId()
const connection = useConnectionStore()
const serverText = computed(() => props.snapshot.collab.privateNote?.text ?? '')
const draft = ref(serverText.value)
const dirty = ref(false)
const saving = ref(false)
const error = ref<string | null>(null)
let timer: ReturnType<typeof setTimeout> | null = null

watch(serverText, (text) => {
  if (!dirty.value && !saving.value) draft.value = text
})

function onInput(value: string) {
  draft.value = value.slice(0, NOTE_MAX)
  dirty.value = draft.value !== serverText.value
  error.value = null
  if (timer) clearTimeout(timer)
  if (dirty.value) timer = setTimeout(save, SAVE_DELAY_MS)
}

async function save() {
  if (timer) clearTimeout(timer)
  timer = null
  if (!dirty.value || saving.value) return
  saving.value = true
  const text = draft.value
  const res = await sendPlayerCommand(props.snapshot.encounterId, { kind: 'notes.save', text })
  saving.value = false
  if (res.ok) {
    dirty.value = draft.value !== text
    if (dirty.value) timer = setTimeout(save, SAVE_DELAY_MS)
  } else {
    error.value = res.message
  }
}

onBeforeUnmount(() => {
  if (timer) clearTimeout(timer)
  if (dirty.value) void save()
})

const status = computed(() => {
  if (error.value) return error.value
  if (saving.value) return 'Saving…'
  if (dirty.value) return connection.writesAllowed ? 'Unsaved changes' : 'Not saved (offline)'
  return 'Saved'
})
</script>

<template>
  <div class="grid gap-2">
    <label :for="id" class="text-sm font-medium">
      My notes
      <span class="font-normal text-muted">(only you can see these)</span>
    </label>
    <textarea
      :id="id"
      :value="draft"
      :maxlength="NOTE_MAX"
      rows="8"
      class="min-h-40 w-full resize-y rounded-control border border-line bg-canvas p-3 text-base text-ink placeholder:text-muted"
      placeholder="Plans, reminders, things to try next turn…"
      :aria-describedby="`${id}-status`"
      @input="onInput(($event.target as HTMLTextAreaElement).value)"
      @blur="save"
    />
    <div class="flex items-center justify-between gap-2">
      <p
        :id="`${id}-status`"
        class="text-sm"
        :class="error ? 'text-critical' : 'text-muted'"
        aria-live="polite"
      >
        {{ status }}
      </p>
      <BaseButton
        v-if="dirty"
        :loading="saving"
        :disabled="!connection.writesAllowed"
        disabled-reason="Changes are paused while offline."
        @click="save"
      >
        Save now
      </BaseButton>
    </div>
  </div>
</template>
