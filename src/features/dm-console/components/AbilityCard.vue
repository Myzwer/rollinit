<script setup lang="ts">
import { Check, ChevronDown, Info, Sparkles, Undo2 } from '@lucide/vue'
import { computed, ref, useId } from 'vue'
import type { Ability } from '@/schemas/creature'
import {
  ABILITY_LABELS,
  ACTION_TYPE_LABELS,
  formatMod,
  type Availability,
  type UsageSummary,
} from '../model/abilities'

/**
 * Compact ability card. Expanding the description and marking the ability used are separate
 * affordances: reading never records usage.
 */
const props = withDefaults(
  defineProps<{
    ability: Ability
    availability: Availability
    usage: UsageSummary
    /** Show the original wording expanded (Full view). */
    expanded?: boolean
    showActions?: boolean
    disabledReason?: string
    busy?: boolean
  }>(),
  { expanded: false, showActions: true, disabledReason: undefined, busy: false },
)
const emit = defineEmits<{ markUsed: []; undoUse: []; concentrate: [] }>()

const open = ref(props.expanded)
const detailsId = useId()
const collapsedSummary = computed(() => props.ability.priority === 'situational' && !open.value)

const chips = computed(() => {
  const m = props.ability.mechanics
  if (!m) return []
  const out: string[] = []
  if (m.attackBonus !== undefined) out.push(`Hit ${formatMod(m.attackBonus)}`)
  if (m.saveDc !== undefined)
    out.push(`DC ${m.saveDc}${m.saveAbility ? ` ${ABILITY_LABELS[m.saveAbility]}` : ''}`)
  if (m.range) out.push(m.range)
  if (m.area) out.push(m.area)
  for (const d of m.damage ?? []) out.push(`${d.expression}${d.type ? ` ${d.type}` : ''}`)
  return out
})

const statusClass = computed(
  () =>
    ({
      available: 'text-success',
      unlimited: 'text-muted',
      untracked: 'text-muted',
      spent: 'text-critical',
      not_ready: 'text-attention',
      round_limit: 'text-attention',
      used_once: 'text-muted',
    })[props.availability.status],
)
</script>

<template>
  <article
    class="grid gap-1.5 rounded-panel border border-line bg-surface p-3"
    :class="availability.usable ? '' : 'opacity-80'"
    :data-ability="ability.id"
  >
    <header class="flex flex-wrap items-baseline gap-x-2 gap-y-1">
      <h4 class="font-sans text-base font-semibold">{{ ability.name }}</h4>
      <span class="rounded-control border border-line px-1.5 text-xs text-muted">
        {{ ACTION_TYPE_LABELS[ability.actionType] }}
      </span>
      <span class="tabular text-sm" :class="statusClass">{{ availability.label }}</span>
      <span v-if="usage.count > 0" class="tabular text-xs text-muted">
        Used {{ usage.count }}×<template v-if="usage.lastRound !== null">
          · last R{{ usage.lastRound }}</template
        >
        <template v-if="usage.usedThisTurn"> · this turn</template>
      </span>
    </header>

    <p v-if="!collapsedSummary" class="text-[0.95rem] leading-snug">{{ ability.summary }}</p>
    <ul v-if="chips.length && !collapsedSummary" class="flex flex-wrap gap-1">
      <li
        v-for="chip in chips"
        :key="chip"
        class="tabular rounded-control bg-canvas px-1.5 py-0.5 text-sm text-ink"
      >
        {{ chip }}
      </li>
    </ul>
    <p
      v-if="ability.manualAdjudication && !collapsedSummary"
      class="flex gap-1.5 text-sm text-attention"
    >
      <Info class="mt-0.5 size-4 shrink-0" aria-hidden="true" />
      <span>DM adjudicates: {{ ability.manualAdjudication.reason }}</span>
    </p>
    <ul v-if="ability.synergies?.length && !collapsedSummary" class="grid gap-0.5">
      <li v-for="(s, i) in ability.synergies" :key="i" class="text-sm text-muted italic">
        {{ s.text }}
      </li>
    </ul>

    <div
      v-if="open"
      :id="detailsId"
      class="rounded-control bg-canvas p-2 text-sm whitespace-pre-line text-muted"
    >
      {{ ability.fullText || 'No original text supplied.' }}
    </div>

    <footer class="flex flex-wrap items-center gap-2">
      <button
        type="button"
        class="inline-flex min-h-touch items-center gap-1 rounded-control px-2 text-sm text-muted hover:bg-raised hover:text-ink"
        :aria-expanded="open"
        :aria-controls="detailsId"
        @click="open = !open"
      >
        <ChevronDown
          class="size-4 transition-transform"
          :class="open ? 'rotate-180' : ''"
          aria-hidden="true"
        />
        {{ open ? 'Hide details' : collapsedSummary ? 'Show mechanics' : 'Details' }}
      </button>
      <template v-if="showActions && ability.actionType !== 'passive'">
        <button
          type="button"
          class="inline-flex min-h-touch items-center gap-1 rounded-control border border-line bg-raised px-3 text-sm font-medium hover:bg-line disabled:cursor-not-allowed disabled:opacity-50"
          :disabled="disabledReason !== undefined || busy"
          :title="disabledReason"
          data-testid="mark-used"
          @click="emit('markUsed')"
        >
          <Check class="size-4" aria-hidden="true" />
          Mark used
        </button>
        <button
          v-if="ability.concentration"
          type="button"
          class="inline-flex min-h-touch items-center gap-1 rounded-control border border-line px-3 text-sm hover:bg-raised disabled:cursor-not-allowed disabled:opacity-50"
          :disabled="disabledReason !== undefined || busy"
          :title="disabledReason"
          @click="emit('concentrate')"
        >
          <Sparkles class="size-4" aria-hidden="true" />
          Concentrate
        </button>
        <button
          v-if="usage.count > 0"
          type="button"
          class="inline-flex min-h-touch items-center gap-1 rounded-control px-2 text-sm text-muted hover:bg-raised hover:text-ink disabled:cursor-not-allowed disabled:opacity-50"
          :disabled="disabledReason !== undefined || busy"
          @click="emit('undoUse')"
        >
          <Undo2 class="size-4" aria-hidden="true" />
          Undo use
        </button>
      </template>
    </footer>
  </article>
</template>
