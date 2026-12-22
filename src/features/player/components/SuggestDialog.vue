<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { useConnectionStore } from '@/lib/stores/connection'
import BaseButton from '@/lib/ui/BaseButton.vue'
import BaseDialog from '@/lib/ui/BaseDialog.vue'
import { SUGGESTION_MAX } from '@/schemas/collab'
import type { PlayerSnapshot } from '@/schemas/contracts'
import { sendPlayerCommand } from '../composables/usePlayerCommand'
import { mySuggestionTo } from '../model/view'

/**
 * Send one idea to another player for their upcoming turn. One suggestion per recipient per
 * upcoming turn (editing replaces it); it is shown to them quietly when that turn starts.
 */
const props = defineProps<{ snapshot: PlayerSnapshot }>()
const open = defineModel<boolean>('open', { required: true })

const connection = useConnectionStore()
const recipients = computed(() =>
  props.snapshot.public.participants.filter((p) => p.id !== props.snapshot.seat.participantId),
)
const recipient = ref<string | null>(null)
const text = ref('')
const saving = ref(false)
const message = ref<string | null>(null)
const existing = computed(() =>
  recipient.value ? mySuggestionTo(props.snapshot, recipient.value) : null,
)

watch(open, (isOpen) => {
  if (isOpen) {
    message.value = null
    recipient.value = recipient.value ?? recipients.value[0]?.id ?? null
  }
})
watch(
  existing,
  (s) => {
    text.value = s?.text ?? ''
  },
  { immediate: true },
)

async function send() {
  if (!recipient.value || !text.value.trim()) return
  saving.value = true
  message.value = null
  const res = await sendPlayerCommand(props.snapshot.encounterId, {
    kind: 'suggestion.upsert',
    recipientParticipantId: recipient.value,
    text: text.value.trim(),
  })
  saving.value = false
  if (res.ok) open.value = false
  else
    message.value =
      res.error.code === 'target_not_found'
        ? 'That player is not taking suggestions right now.'
        : res.message
}
</script>

<template>
  <BaseDialog
    v-model:open="open"
    title="Suggest an idea"
    description="They will see it quietly at the start of their next turn."
  >
    <form id="suggest-form" class="grid gap-3" @submit.prevent="send">
      <fieldset class="grid gap-1">
        <legend class="mb-1 text-sm font-medium">For</legend>
        <label
          v-for="p in recipients"
          :key="p.id"
          class="flex min-h-touch items-center gap-2 rounded-control border px-3"
          :class="recipient === p.id ? 'border-highlight bg-surface' : 'border-line'"
        >
          <input v-model="recipient" type="radio" name="recipient" :value="p.id" />
          {{ p.displayName }}
        </label>
      </fieldset>
      <label class="grid gap-1">
        <span class="text-sm font-medium">
          {{ existing ? 'Update your suggestion' : 'Suggestion' }}
        </span>
        <textarea
          v-model="text"
          rows="3"
          :maxlength="SUGGESTION_MAX"
          class="w-full resize-y rounded-control border border-line bg-canvas p-3 text-ink"
        />
        <span class="tabular text-right text-sm text-muted"
          >{{ text.length }}/{{ SUGGESTION_MAX }}</span
        >
      </label>
      <p v-if="message" role="alert" class="text-sm text-critical">{{ message }}</p>
    </form>
    <template #actions>
      <BaseButton variant="ghost" @click="open = false">Cancel</BaseButton>
      <BaseButton
        type="submit"
        form="suggest-form"
        variant="primary"
        :loading="saving"
        :disabled="!recipient || !text.trim() || !connection.writesAllowed"
      >
        {{ existing ? 'Update' : 'Send' }}
      </BaseButton>
    </template>
  </BaseDialog>
</template>
