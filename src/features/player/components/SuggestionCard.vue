<script setup lang="ts">
import { Lightbulb, X } from '@lucide/vue'
import { computed, ref } from 'vue'
import { useConnectionStore } from '@/lib/stores/connection'
import BaseButton from '@/lib/ui/BaseButton.vue'
import type { PlayerSnapshot } from '@/schemas/contracts'
import { sendPlayerCommand } from '../composables/usePlayerCommand'
import { participantName, turnStartSuggestions } from '../model/view'

/** Quiet start-of-turn card. Non-blocking, no sound, gone when dismissed or when the turn ends. */
const props = defineProps<{ snapshot: PlayerSnapshot }>()

const connection = useConnectionStore()
const items = computed(() => turnStartSuggestions(props.snapshot))
const hidden = ref(new Set<string>())
const visible = computed(() => items.value.filter((s) => !hidden.value.has(s.id)))
const error = ref<string | null>(null)

async function dismiss(id: string) {
  hidden.value = new Set([...hidden.value, id])
  const res = await sendPlayerCommand(props.snapshot.encounterId, {
    kind: 'suggestion.dismiss',
    suggestionId: id,
  })
  if (!res.ok) error.value = res.message
}

async function dismissAll() {
  hidden.value = new Set(items.value.map((s) => s.id))
  const res = await sendPlayerCommand(props.snapshot.encounterId, {
    kind: 'suggestion.dismiss_all',
  })
  if (!res.ok) error.value = res.message
}

async function optOut() {
  const res = await sendPlayerCommand(props.snapshot.encounterId, {
    kind: 'suggestions.set_opt_out',
    optOut: true,
  })
  if (res.ok) await dismissAll()
  else error.value = res.message
}
</script>

<template>
  <aside
    v-if="visible.length"
    aria-labelledby="suggest-card-heading"
    class="grid gap-2 rounded-panel border border-line bg-raised p-3"
  >
    <header class="flex items-center gap-2">
      <Lightbulb class="size-5 text-highlight" aria-hidden="true" />
      <h2 id="suggest-card-heading" class="text-base">Ideas from your party</h2>
      <BaseButton
        v-if="visible.length > 1"
        variant="ghost"
        class="ml-auto"
        :disabled="!connection.writesAllowed"
        @click="dismissAll"
      >
        Dismiss all
      </BaseButton>
    </header>
    <ul class="grid gap-2">
      <li
        v-for="s in visible"
        :key="s.id"
        class="flex items-start gap-2 rounded-control bg-surface px-3 py-2"
      >
        <p class="min-w-0 flex-1">
          <span class="text-sm text-muted"
            >{{ participantName(snapshot.public, s.senderParticipantId) }}:</span
          >
          {{ s.text }}
        </p>
        <button
          type="button"
          class="inline-flex size-touch shrink-0 items-center justify-center rounded-control text-muted hover:bg-line hover:text-ink"
          :aria-label="`Dismiss suggestion from ${participantName(snapshot.public, s.senderParticipantId)}`"
          @click="dismiss(s.id)"
        >
          <X class="size-5" aria-hidden="true" />
        </button>
      </li>
    </ul>
    <button type="button" class="justify-self-start text-sm text-muted underline" @click="optOut">
      Don't send me suggestions
    </button>
    <p v-if="error" role="alert" class="text-sm text-critical">{{ error }}</p>
  </aside>
</template>
