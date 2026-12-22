<script setup lang="ts">
import { Minus, Plus, Sparkles } from '@lucide/vue'
import { computed } from 'vue'
import type { CreatureDefinitionV1 } from '@/schemas/creature'
import type { CreatureInstance, LiveStateV1 } from '@/schemas/live-state'
import { actionEconomy, resourceViews } from '../model/abilities'
import { cueViews } from '../model/cues'
import { useCreatureActions } from '../composables/useCreatureActions'

/** Small resource row: action economy, counters, recharge, concentration, ongoing effects, cues. */
const props = withDefaults(
  defineProps<{
    state: LiveStateV1
    def: CreatureDefinitionV1
    creature: CreatureInstance
    disabledReason: string | undefined
    showCues?: boolean
  }>(),
  { showCues: true },
)

const actions = useCreatureActions()
const economy = computed(() => actionEconomy(props.state, props.def, props.creature))
const resources = computed(() => resourceViews(props.def, props.creature))
const cues = computed(() => (props.showCues ? cueViews(props.def) : []))
const writable = computed(() => props.disabledReason === undefined)

function step(id: string, name: string, delta: number) {
  const rs = props.creature.resources[id]
  if (rs?.kind !== 'counter') return
  const next = Math.max(0, Math.min(rs.max, rs.current + delta))
  if (next !== rs.current) void actions.setCounter(props.creature, id, next, name)
}
</script>

<template>
  <section class="grid gap-2" aria-label="Turn economy and resources">
    <ul class="flex flex-wrap gap-1.5 text-sm">
      <template v-if="economy.ownTurn">
        <li
          class="rounded-control border px-2 py-1"
          :class="economy.action ? 'border-line text-muted' : 'border-success text-success'"
        >
          Action: {{ economy.action ? 'used' : 'available' }}
        </li>
        <li
          class="rounded-control border px-2 py-1"
          :class="economy.bonusAction ? 'border-line text-muted' : 'border-success text-success'"
        >
          Bonus: {{ economy.bonusAction ? 'used' : 'available' }}
        </li>
      </template>
      <li
        class="rounded-control border px-2 py-1"
        :class="
          economy.reactionAvailable ? 'border-success text-success' : 'border-line text-muted'
        "
        data-testid="reaction-status"
      >
        Reaction: {{ economy.reactionAvailable ? 'available' : 'used' }}
      </li>
      <li
        v-for="r in resources"
        :key="r.id"
        class="flex items-center gap-1 rounded-control border border-line bg-surface py-0.5 pr-0.5 pl-2"
        :title="r.refreshNote ?? undefined"
      >
        <span class="text-muted">{{ r.name }}</span>
        <span class="tabular font-semibold">{{ r.display }}</span>
        <template v-if="r.control === 'counter'">
          <button
            type="button"
            class="inline-flex size-8 items-center justify-center rounded-control hover:bg-raised disabled:opacity-40"
            :aria-label="`Spend one ${r.name}`"
            :disabled="!writable || actions.busy(creature, `res:${r.id}`)"
            @click="step(r.id, r.name, -1)"
          >
            <Minus class="size-4" aria-hidden="true" />
          </button>
          <button
            type="button"
            class="inline-flex size-8 items-center justify-center rounded-control hover:bg-raised disabled:opacity-40"
            :aria-label="`Restore one ${r.name}`"
            :disabled="!writable || actions.busy(creature, `res:${r.id}`)"
            @click="step(r.id, r.name, 1)"
          >
            <Plus class="size-4" aria-hidden="true" />
          </button>
        </template>
        <button
          v-else-if="r.control === 'recharge' && r.state?.kind === 'recharge'"
          type="button"
          class="min-h-8 rounded-control px-2 text-sm hover:bg-raised disabled:opacity-40"
          :disabled="!writable || actions.busy(creature, `res:${r.id}`)"
          @click="actions.setRecharge(creature, r.id, !r.state.ready, r.name)"
        >
          Mark {{ r.state.ready ? 'spent' : 'ready' }}
        </button>
      </li>
    </ul>

    <div
      v-if="creature.concentration"
      class="flex flex-wrap items-center gap-2 rounded-control border border-highlight bg-raised px-2 py-1 text-sm"
    >
      <Sparkles class="size-4 text-highlight" aria-hidden="true" />
      <span>
        Concentrating on <strong>{{ creature.concentration.label }}</strong>
        <span class="text-muted"> since R{{ creature.concentration.startedRound }}</span>
      </span>
      <button
        type="button"
        class="ml-auto min-h-8 rounded-control px-2 text-sm text-muted hover:bg-line hover:text-ink disabled:opacity-40"
        :disabled="!writable || actions.busy(creature, 'concentration')"
        @click="actions.endConcentration(creature)"
      >
        End concentration
      </button>
    </div>

    <ul v-if="creature.ongoing.length" class="grid gap-1 text-sm">
      <li v-for="o in creature.ongoing" :key="o.id" class="text-muted">
        Ongoing ({{ o.when.replaceAll('_', ' ') }}): {{ o.text }}
      </li>
    </ul>

    <details v-if="cues.length" class="text-sm">
      <summary class="min-h-8 cursor-pointer text-muted">Cues ({{ cues.length }})</summary>
      <ul class="mt-1 grid gap-1">
        <li v-for="cue in cues" :key="cue.id">
          <span class="text-highlight">{{ cue.when }}:</span> {{ cue.text }}
        </li>
      </ul>
    </details>
  </section>
</template>
