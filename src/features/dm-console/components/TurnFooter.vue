<script setup lang="ts">
import { Crown, SkipForward } from '@lucide/vue'
import BaseButton from '@/lib/ui/BaseButton.vue'
import type { InterludeView } from '../model/interlude'

/**
 * Bottom of the initiative sidebar. Normally one "Next turn" action. While a legendary/villain
 * opportunity is open, the DM uses one option or skips it first (the engine refuses to advance
 * past an unresolved interlude), so the next turn's timer never starts early.
 */
defineProps<{
  interlude: InterludeView | null
  nextLabel: string | null
  disabledReason: string | undefined
  busy: boolean
  interludeBusy: boolean
}>()
const emit = defineEmits<{
  next: []
  useOption: [creatureId: string, abilityId: string]
  skip: []
}>()
</script>

<template>
  <div class="grid gap-2 border-t border-line bg-surface p-2">
    <section
      v-if="interlude"
      class="grid gap-2 rounded-panel border border-highlight bg-raised p-2"
      aria-labelledby="interlude-title"
      data-testid="interlude"
    >
      <h2 id="interlude-title" class="flex items-center gap-2 font-sans text-sm font-semibold">
        <Crown class="size-4 text-highlight" aria-hidden="true" />
        {{ interlude.title }}
      </h2>
      <ul class="grid gap-1">
        <li v-for="o in interlude.options" :key="`${o.creature.id}:${o.ability.id}`">
          <button
            type="button"
            class="grid min-h-touch w-full gap-0.5 rounded-control border border-line bg-surface px-2 py-1 text-left text-sm hover:bg-line disabled:cursor-not-allowed disabled:opacity-50"
            :disabled="!o.availability.usable || interludeBusy || disabledReason !== undefined"
            @click="emit('useOption', o.creature.id, o.ability.id)"
          >
            <span class="font-medium">
              {{ o.ability.name }}
              <span v-if="o.recommended" class="text-xs text-highlight">· suggested next</span>
            </span>
            <span class="text-xs text-muted">{{ o.availability.label }}</span>
          </button>
        </li>
      </ul>
      <BaseButton
        :loading="interludeBusy"
        :disabled="disabledReason !== undefined"
        :disabled-reason="disabledReason"
        @click="emit('skip')"
      >
        Skip opportunity
      </BaseButton>
    </section>
    <BaseButton
      v-else
      variant="primary"
      class="w-full"
      :loading="busy"
      :disabled="disabledReason !== undefined"
      :disabled-reason="disabledReason"
      data-testid="next-turn"
      @click="emit('next')"
    >
      <SkipForward class="size-5" aria-hidden="true" />
      Next turn
      <kbd class="rounded border border-ink/30 px-1 text-xs font-normal">N</kbd>
    </BaseButton>
    <p
      v-if="disabledReason && !interlude"
      class="text-center text-xs text-attention"
      data-testid="next-turn-reason"
    >
      {{ disabledReason }}
    </p>
    <p v-else-if="nextLabel && !interlude" class="truncate text-center text-xs text-muted">
      Up next: {{ nextLabel }}
    </p>
  </div>
</template>
