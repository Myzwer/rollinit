<script setup lang="ts">
import { Keyboard, Pause, Play, SlidersHorizontal, X } from '@lucide/vue'
import { computed } from 'vue'
import BaseButton from '@/lib/ui/BaseButton.vue'
import StatusBadge from '@/lib/ui/StatusBadge.vue'
import type { LiveStateV1 } from '@/schemas/live-state'
import { formatElapsed, turnElapsedMs } from '../model/interlude'
import { useNow } from '../composables/useNow'
import { useDmConsoleStore } from '../store'

/** Encounter status strip plus the single feedback line (silent by default; errors are alerts). */
const props = defineProps<{
  state: LiveStateV1
  currentLabel: string | null
  disabledReason: string | undefined
  lifecycleBusy: boolean
}>()
const emit = defineEmits<{ togglePause: [] }>()
const store = useDmConsoleStore()
const now = useNow()

const live = computed(() => props.state.status === 'active' || props.state.status === 'paused')
const elapsed = computed(() =>
  props.state.turn ? formatElapsed(turnElapsedMs(props.state.turn, now.value)) : null,
)
</script>

<template>
  <header class="grid gap-2 border-b border-line bg-surface px-4 py-2">
    <div class="flex flex-wrap items-center gap-x-4 gap-y-2">
      <h1 class="text-xl" data-testid="encounter-name">{{ state.name }}</h1>
      <p v-if="live" class="tabular flex items-center gap-2 text-muted">
        <span>Round {{ state.round }}</span>
        <span v-if="currentLabel" aria-hidden="true">·</span>
        <span v-if="currentLabel" class="text-ink">{{ currentLabel }}</span>
        <span v-if="elapsed" :title="'Time on this turn'">{{ elapsed }}</span>
      </p>
      <StatusBadge v-if="state.status === 'paused'" status="attention" label="Paused" />
      <StatusBadge v-else-if="state.status === 'completed'" status="available" label="Completed" />
      <StatusBadge v-else-if="state.status === 'abandoned'" status="defeated" label="Abandoned" />
      <div class="ml-auto flex flex-wrap gap-2">
        <BaseButton
          v-if="live"
          variant="ghost"
          :loading="lifecycleBusy"
          :disabled="disabledReason !== undefined"
          :disabled-reason="disabledReason"
          aria-keyshortcuts="P"
          data-testid="pause-toggle"
          @click="emit('togglePause')"
        >
          <template v-if="state.status === 'paused'">
            <Play class="size-4" aria-hidden="true" />Resume
          </template>
          <template v-else><Pause class="size-4" aria-hidden="true" />Pause</template>
        </BaseButton>
        <BaseButton
          v-if="state.status !== 'abandoned'"
          :variant="store.overridesOpen ? 'primary' : 'secondary'"
          :aria-pressed="store.overridesOpen"
          aria-keyshortcuts="O"
          data-testid="overrides-toggle"
          @click="store.overridesOpen = !store.overridesOpen"
        >
          <SlidersHorizontal class="size-4" aria-hidden="true" />Overrides
        </BaseButton>
        <BaseButton variant="ghost" aria-label="Keyboard shortcuts" @click="store.helpOpen = true">
          <Keyboard class="size-4" aria-hidden="true" />
        </BaseButton>
      </div>
    </div>

    <div aria-live="polite" class="min-h-0">
      <div
        v-if="store.feedback"
        :key="store.feedback.id"
        :role="store.feedback.tone === 'error' ? 'alert' : 'status'"
        data-testid="feedback"
        class="flex flex-wrap items-center gap-2 rounded-control px-2 py-1 text-sm"
        :class="store.feedback.tone === 'error' ? 'bg-critical-bg text-critical' : 'text-muted'"
      >
        <span class="flex-1">{{ store.feedback.text }}</span>
        <BaseButton
          v-if="store.feedback.retry"
          variant="secondary"
          @click="store.feedback.retry?.()"
        >
          Retry
        </BaseButton>
        <BaseButton variant="ghost" aria-label="Dismiss message" @click="store.clearFeedback()">
          <X class="size-4" aria-hidden="true" />
        </BaseButton>
      </div>
    </div>
  </header>
</template>
