<script setup lang="ts">
import { Brain, Hand, Link2 } from '@lucide/vue'
import { computed } from 'vue'
import type { Ability, CreatureDefinitionV1 } from '@/schemas/creature'
import { ABILITY_LABELS, ACTION_TYPE_LABELS, signed } from '../core/creature-view'

/** Compact mechanics first; original wording only when expanded. Read-only (no usage here). */
const props = defineProps<{ ability: Ability; creature: CreatureDefinitionV1 }>()

const chips = computed(() => {
  const m = props.ability.mechanics
  const out: string[] = []
  if (!m) return out
  if (m.attackBonus !== undefined) out.push(`Attack ${signed(m.attackBonus)}`)
  if (m.saveDc !== undefined) {
    out.push(`DC ${m.saveDc}${m.saveAbility ? ` ${ABILITY_LABELS[m.saveAbility]}` : ''}`)
  }
  if (m.range) out.push(m.range)
  if (m.area) out.push(m.area)
  for (const d of m.damage ?? []) out.push(`${d.expression}${d.type ? ` ${d.type}` : ''}`)
  return out
})

const costText = computed(() => {
  const c = props.ability.cost
  if (!c) return null
  const r = props.creature.resources.find((x) => x.id === c.resourceId)
  return `Uses ${c.amount} × ${r?.name ?? c.resourceId}`
})

const nameOf = (id: string) => props.creature.abilities.find((a) => a.id === id)?.name ?? id
</script>

<template>
  <article class="grid gap-2 rounded-control border border-line bg-canvas p-3">
    <header class="flex flex-wrap items-baseline justify-between gap-2">
      <h4 class="font-sans text-base font-semibold">{{ ability.name }}</h4>
      <span class="text-sm text-muted">
        {{ ACTION_TYPE_LABELS[ability.actionType] }}
        <template v-if="ability.priority === 'situational'"> · situational</template>
      </span>
    </header>
    <p class="text-sm">{{ ability.summary }}</p>
    <ul v-if="chips.length" class="flex flex-wrap gap-1" aria-label="Mechanics">
      <li
        v-for="chip in chips"
        :key="chip"
        class="tabular rounded-control border border-line px-2 py-0.5 text-sm"
      >
        {{ chip }}
      </li>
    </ul>
    <p v-if="costText || ability.concentration" class="flex flex-wrap gap-3 text-sm text-muted">
      <span v-if="costText">{{ costText }}</span>
      <span v-if="ability.concentration" class="inline-flex items-center gap-1">
        <Brain class="size-4" aria-hidden="true" />Concentration
      </span>
    </p>
    <p
      v-if="ability.manualAdjudication"
      class="flex items-start gap-2 rounded-control bg-attention-bg px-2 py-1 text-sm"
    >
      <Hand class="mt-0.5 size-4 shrink-0 text-attention" aria-hidden="true" />
      <span><strong>DM decides:</strong> {{ ability.manualAdjudication.reason }}</span>
    </p>
    <p v-if="ability.ongoingReminder" class="text-sm text-muted">
      Reminder ({{ ability.ongoingReminder.when.replaceAll('_', ' ') }}):
      {{ ability.ongoingReminder.text }}
    </p>
    <ul v-if="ability.synergies?.length" class="grid gap-1 text-sm text-muted">
      <li v-for="(s, i) in ability.synergies" :key="i" class="flex items-start gap-2">
        <Link2 class="mt-0.5 size-4 shrink-0" aria-hidden="true" />
        <span>
          {{ s.text }}
          <template v-if="s.relatedAbilityIds?.length">
            ({{ s.relatedAbilityIds.map(nameOf).join(', ') }})
          </template>
        </span>
      </li>
    </ul>
    <details v-if="ability.fullText" class="text-sm">
      <summary class="cursor-pointer text-muted">Original text</summary>
      <p class="mt-1 whitespace-pre-wrap">{{ ability.fullText }}</p>
    </details>
  </article>
</template>
