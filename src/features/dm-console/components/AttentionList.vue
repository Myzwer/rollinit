<script setup lang="ts">
import { Bell, ChevronDown } from '@lucide/vue'
import { computed, ref } from 'vue'
import type { LiveStateV1 } from '@/schemas/live-state'
import type { Prompt } from '@/schemas/prompts'
import { PROMPT_TITLES, type AttentionItem } from '../model/prompts'
import { useDmCommands } from '../composables/useDmCommands'
import { useDmConsoleStore } from '../store'

/**
 * Contextual attention list: grouped, ordered, non-blocking. Each item has one obvious action
 * plus a dismiss/defer where it applies. Nothing here auto-resolves.
 */
const props = defineProps<{
  items: AttentionItem[]
  state: LiveStateV1
  disabledReason: string | undefined
}>()
const store = useDmConsoleStore()
const { run, isBusy } = useDmCommands()
const expanded = ref(true)
const writable = computed(() => props.disabledReason === undefined)

type Outcome =
  'maintained' | 'lost' | 'recharged' | 'not_recharged' | 'continued' | 'acknowledged' | 'reviewed'

function resolve(p: Prompt, outcome: Outcome, label: string) {
  void run(
    `prompt:${p.id}`,
    { kind: 'prompt.resolve', promptId: p.id, resolution: { outcome } },
    label,
  )
}
function dismiss(p: Prompt) {
  void run(`prompt:${p.id}`, { kind: 'prompt.dismiss', promptId: p.id }, 'Dismissed')
}
function abilityNames(p: Prompt): string {
  if (p.kind !== 'end_turn_reminder') return ''
  const c = props.state.creatures.find((x) => x.id === p.creatureId)
  const def = c ? props.state.definitions[c.definitionKey] : undefined
  return p.unusedAbilityIds
    .map((id) => def?.abilities.find((a) => a.id === id)?.name ?? id)
    .join(', ')
}
const btn =
  'inline-flex min-h-touch items-center rounded-control border border-line bg-raised px-3 text-sm font-medium hover:bg-line disabled:cursor-not-allowed disabled:opacity-50'
const ghost =
  'inline-flex min-h-touch items-center rounded-control px-2 text-sm text-muted hover:bg-raised hover:text-ink disabled:cursor-not-allowed disabled:opacity-50'
</script>

<template>
  <section
    v-if="items.length"
    class="rounded-panel border border-attention bg-attention-bg/40"
    aria-labelledby="attention-title"
    data-testid="attention"
  >
    <h2 id="attention-title" class="font-sans text-base">
      <button
        type="button"
        class="flex min-h-touch w-full items-center gap-2 px-3 text-left font-semibold text-attention"
        :aria-expanded="expanded"
        @click="expanded = !expanded"
      >
        <Bell class="size-4" aria-hidden="true" />
        Needs attention ({{ items.length }})
        <ChevronDown
          class="ml-auto size-4 transition-transform"
          :class="expanded ? 'rotate-180' : ''"
          aria-hidden="true"
        />
      </button>
    </h2>
    <ul v-if="expanded" class="grid gap-1 px-2 pb-2">
      <li
        v-for="(item, i) in items"
        :key="item.kind === 'prompt' ? item.prompt.id : `${item.kind}-${i}`"
        class="flex flex-wrap items-center gap-2 rounded-control bg-surface px-2 py-1"
      >
        <template v-if="item.kind === 'pending_damage'">
          <span class="flex-1">
            {{ item.count }} damage {{ item.count === 1 ? 'report needs' : 'reports need' }} a
            decision
          </span>
          <button type="button" :class="btn" @click="store.tab = 'damage'">Open Damage</button>
        </template>

        <template v-else-if="item.kind === 'defeat'">
          <span class="flex-1">{{ item.creatureLabel }} is at 0 HP</span>
          <button
            type="button"
            :class="btn"
            :disabled="!writable"
            @click="store.defeatCreatureId = item.creatureId"
          >
            Confirm defeat…
          </button>
        </template>

        <template v-else>
          <span class="grid min-w-0 flex-1">
            <span class="font-medium">
              {{ PROMPT_TITLES[item.prompt.kind] }}
              <template v-if="item.creatureLabel"> · {{ item.creatureLabel }}</template>
              <span v-if="item.deferred" class="text-sm text-attention"> · deferred</span>
            </span>
            <span class="text-sm text-muted">
              <template v-if="item.prompt.kind === 'concentration_check'">
                DC {{ item.prompt.dc
                }}<template v-if="item.prompt.neededRoll !== null">
                  · needs {{ item.prompt.neededRoll }}+</template
                >
              </template>
              <template v-else-if="item.prompt.kind === 'recharge_check'">
                Roll d6: recharges on {{ item.prompt.threshold }}–6
              </template>
              <template v-else-if="item.prompt.kind === 'end_turn_reminder'">
                Unused: {{ abilityNames(item.prompt) }}
              </template>
              <template
                v-else-if="item.prompt.kind === 'cue' || item.prompt.kind === 'ongoing_effect'"
              >
                {{ item.prompt.text }}
              </template>
              <template v-else-if="item.prompt.kind === 'correction_review'">
                {{ item.prompt.reason }}
              </template>
            </span>
          </span>
          <span class="flex flex-wrap gap-1">
            <template v-if="item.prompt.kind === 'concentration_check'">
              <button
                type="button"
                :class="btn"
                :disabled="!writable || isBusy(`prompt:${item.prompt.id}`)"
                @click="resolve(item.prompt, 'maintained', 'Concentration maintained')"
              >
                Maintained
              </button>
              <button
                type="button"
                :class="btn"
                :disabled="!writable || isBusy(`prompt:${item.prompt.id}`)"
                @click="resolve(item.prompt, 'lost', 'Concentration lost')"
              >
                Lost
              </button>
            </template>
            <template v-else-if="item.prompt.kind === 'recharge_check'">
              <button
                type="button"
                :class="btn"
                :disabled="!writable"
                @click="resolve(item.prompt, 'recharged', 'Recharged')"
              >
                Recharged
              </button>
              <button
                type="button"
                :class="btn"
                :disabled="!writable"
                @click="resolve(item.prompt, 'not_recharged', 'Not recharged')"
              >
                Not recharged
              </button>
            </template>
            <template v-else-if="item.prompt.kind === 'defeat_confirmation'">
              <button
                type="button"
                :class="btn"
                :disabled="!writable || !item.prompt.creatureId"
                @click="store.defeatCreatureId = item.prompt.creatureId ?? null"
              >
                Confirm defeat…
              </button>
            </template>
            <template v-else-if="item.prompt.kind === 'end_turn_reminder'">
              <button
                type="button"
                :class="btn"
                :disabled="!writable"
                @click="resolve(item.prompt, 'continued', 'Continued')"
              >
                Continue
              </button>
            </template>
            <template v-else-if="item.prompt.kind === 'correction_review'">
              <button type="button" :class="btn" @click="store.tab = 'damage'">Review</button>
            </template>
            <template v-else>
              <button
                type="button"
                :class="btn"
                :disabled="!writable"
                @click="resolve(item.prompt, 'acknowledged', 'Acknowledged')"
              >
                Got it
              </button>
            </template>
            <button
              v-if="
                item.prompt.kind === 'cue' ||
                item.prompt.kind === 'ongoing_effect' ||
                item.prompt.kind === 'end_turn_reminder'
              "
              type="button"
              :class="ghost"
              :disabled="!writable"
              @click="dismiss(item.prompt)"
            >
              Dismiss
            </button>
          </span>
        </template>
      </li>
    </ul>
  </section>
</template>
