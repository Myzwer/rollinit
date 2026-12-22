<script setup lang="ts">
import { Flag, Lightbulb, NotebookPen, Pause, Timer } from '@lucide/vue'
import { computed, ref } from 'vue'
import { useConnectionStore } from '@/lib/stores/connection'
import BaseButton from '@/lib/ui/BaseButton.vue'
import StatusBadge from '@/lib/ui/StatusBadge.vue'
import type { PlayerSnapshot } from '@/schemas/contracts'
import { sendPlayerCommand } from '../composables/usePlayerCommand'
import { useNow } from '../composables/useNow'
import {
  elapsedMs,
  formatElapsed,
  participantName,
  showPersonalTimer,
  turnStatus,
} from '../model/view'
import { usePlayerUiStore } from '../stores/playerUi'

/**
 * Persistent, glanceable status: who I am, round, whose turn, my personal elapsed timer (my turn
 * only, derived locally from the authoritative start time) and End Turn on my own active turn.
 * No countdown, no flashing, no ranking.
 */
const props = defineProps<{ snapshot: PlayerSnapshot; suggestEnabled: boolean }>()
const emit = defineEmits<{ notes: []; suggest: [] }>()

const ui = usePlayerUiStore()
const connection = useConnectionStore()
const now = useNow()
const ending = ref(false)
const message = ref<string | null>(null)

const me = computed(() => participantName(props.snapshot.public, props.snapshot.seat.participantId))
const status = computed(() => turnStatus(props.snapshot))
const timerVisible = computed(() => showPersonalTimer(props.snapshot))
const elapsed = computed(() =>
  props.snapshot.public.turn ? formatElapsed(elapsedMs(props.snapshot.public.turn, now.value)) : '',
)
const canEnd = computed(
  () => props.snapshot.seat.canEndTurn && props.snapshot.public.status === 'active',
)

async function endTurn() {
  const turn = props.snapshot.public.turn
  if (!turn || !canEnd.value || ending.value) return
  ending.value = true
  message.value = null
  const res = await sendPlayerCommand(
    props.snapshot.encounterId,
    { kind: 'turn.end_mine', expectedTurnOccurrenceId: turn.occurrenceId },
    ui.endTurnCommandId(turn.occurrenceId),
  )
  ending.value = false
  if (!res.ok) message.value = res.message
  else if (res.result.status === 'stale_noop') message.value = 'The turn had already moved on.'
}

defineExpose({ endTurn, canEnd })
</script>

<template>
  <section
    aria-label="Turn status"
    class="grid gap-3 rounded-panel border bg-surface p-3 md:grid-cols-[minmax(0,1fr)_auto] md:items-center"
    :class="status.kind === 'mine' ? 'border-highlight' : 'border-line'"
  >
    <div class="flex min-w-0 flex-wrap items-center gap-x-4 gap-y-2">
      <div class="grid">
        <p class="text-sm text-muted">Playing as</p>
        <p class="font-heading text-lg leading-tight">{{ me }}</p>
      </div>
      <p v-if="snapshot.public.round > 0" class="tabular text-muted">
        Round <span class="text-ink">{{ snapshot.public.round }}</span>
      </p>
      <div class="flex min-w-0 items-center gap-2" aria-live="polite">
        <StatusBadge v-if="status.kind === 'mine'" status="current" label="Your turn" />
        <StatusBadge v-else-if="status.kind === 'on_deck'" status="next" label="You're on deck" />
        <span
          v-else-if="status.kind === 'paused'"
          class="inline-flex items-center gap-1 rounded-control border border-line px-2 py-0.5 text-sm text-muted"
        >
          <Pause class="size-4" aria-hidden="true" /> Paused by the DM
        </span>
        <StatusBadge
          v-else-if="status.kind === 'between_turns'"
          status="pending"
          label="Between turns"
        />
        <span v-if="status.kind !== 'mine' && status.actingLabel" class="truncate text-muted">
          Acting: <span class="text-ink">{{ status.actingLabel }}</span>
        </span>
      </div>
      <p
        v-if="timerVisible"
        class="tabular inline-flex items-center gap-1 text-lg"
        :aria-label="`Your turn time ${elapsed}`"
      >
        <Timer class="size-5 text-muted" aria-hidden="true" />
        {{ elapsed }}
      </p>
    </div>

    <div class="flex flex-wrap items-center gap-2">
      <BaseButton variant="ghost" aria-keyshortcuts="n" @click="emit('notes')">
        <NotebookPen class="size-5" aria-hidden="true" /> My notes
      </BaseButton>
      <BaseButton v-if="suggestEnabled" variant="ghost" @click="emit('suggest')">
        <Lightbulb class="size-5" aria-hidden="true" /> Suggest
      </BaseButton>
      <BaseButton
        v-if="snapshot.seat.isActive"
        variant="primary"
        :loading="ending"
        :disabled="!canEnd || !connection.writesAllowed"
        :disabled-reason="
          connection.writesAllowed ? 'Waiting for the DM to finish between turns.' : 'Offline.'
        "
        @click="endTurn"
      >
        <Flag class="size-5" aria-hidden="true" /> End turn
      </BaseButton>
    </div>
    <p v-if="message" role="status" class="text-sm text-attention md:col-span-2">{{ message }}</p>
  </section>
</template>
