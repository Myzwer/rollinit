<script setup lang="ts">
import { EyeOff, Skull, Sparkles, TriangleAlert, User } from '@lucide/vue'
import { nextTick, useTemplateRef, watch } from 'vue'
import StatusBadge from '@/lib/ui/StatusBadge.vue'
import type { Selection } from '../model/inspection'
import type { EntryView } from '../model/initiative'
import HpBar from './HpBar.vue'

/**
 * Persistent initiative list. Clicking a row only changes INSPECTION, never the turn.
 * Current turn and inspection are visibly distinct (badge + border vs raised background + ring).
 */
const props = defineProps<{
  entries: EntryView[]
  selection: Selection
  round: number
}>()
const emit = defineEmits<{ select: [selection: Selection] }>()

/** Keep the current turn in view as the turn moves (never steals focus). */
const nav = useTemplateRef<HTMLElement>('nav')
watch(
  () => props.entries.find((e) => e.isCurrent)?.slot.id,
  async (id) => {
    if (!id) return
    await nextTick()
    nav.value?.querySelector('[data-current]')?.scrollIntoView?.({ block: 'nearest' })
  },
  { immediate: true },
)

const isSelected = (sel: Selection, kind: 'creature' | 'participant', id: string) =>
  sel?.kind === kind && sel.id === id
</script>

<template>
  <nav ref="nav" aria-label="Initiative order">
    <ol class="grid gap-1.5 p-2">
      <li
        v-for="entry in entries"
        :key="entry.slot.id"
        class="rounded-panel border bg-surface"
        :class="[
          entry.isCurrent ? 'border-primary border-l-4' : 'border-line',
          !entry.canAct ? 'opacity-60' : '',
        ]"
        :data-current="entry.isCurrent || undefined"
        :aria-current="entry.isCurrent ? 'step' : undefined"
      >
        <!-- Participant slot -->
        <button
          v-if="entry.kind === 'participant' && entry.participant"
          type="button"
          class="flex min-h-touch w-full items-center gap-2 rounded-panel px-2 py-1.5 text-left hover:bg-raised"
          :class="
            isSelected(selection, 'participant', entry.participant.id)
              ? 'bg-raised ring-2 ring-highlight ring-inset'
              : ''
          "
          :aria-pressed="isSelected(selection, 'participant', entry.participant.id)"
          @click="emit('select', { kind: 'participant', id: entry.participant.id })"
        >
          <span class="tabular w-8 shrink-0 text-center text-lg font-semibold">
            {{ entry.slot.initiative ?? '—' }}
          </span>
          <span class="grid min-w-0 flex-1">
            <span class="flex min-w-0 items-center gap-1.5 font-medium">
              <User class="size-4 shrink-0 text-muted" aria-hidden="true" />
              <span class="truncate">{{ entry.label }}</span>
            </span>
            <span class="text-xs text-muted">
              {{ entry.participant.kind === 'temp_pc' ? 'Temporary PC' : 'PC' }}
              <template v-if="entry.seatClaimed === false"> · seat unclaimed</template>
            </span>
          </span>
          <StatusBadge v-if="entry.isCurrent" status="current" label="Now" />
          <StatusBadge v-else-if="entry.isNext" status="next" label="Next" />
        </button>

        <!-- Creature slot (single or shared-initiative group) -->
        <div v-else class="grid">
          <div v-if="entry.isGroup" class="flex items-center gap-2 px-2 pt-1.5">
            <span class="tabular w-8 shrink-0 text-center text-lg font-semibold">
              {{ entry.slot.initiative ?? '—' }}
            </span>
            <span class="min-w-0 flex-1 truncate text-sm font-medium text-muted">
              {{ entry.label }}
              <span v-if="entry.allegiance === 'ally'"> · Ally</span>
            </span>
            <StatusBadge v-if="entry.isCurrent" status="current" label="Now" />
            <StatusBadge v-else-if="entry.isNext" status="next" label="Next" />
          </div>
          <ul class="grid gap-0.5 p-1" :class="entry.isGroup ? 'pl-4' : ''">
            <li v-for="m in entry.members" :key="m.creature.id">
              <button
                type="button"
                class="flex min-h-touch w-full items-center gap-2 rounded-control px-1.5 py-1 text-left hover:bg-raised"
                :class="[
                  isSelected(selection, 'creature', m.creature.id)
                    ? 'bg-raised ring-2 ring-highlight ring-inset'
                    : '',
                  m.health.state === 'zero' ? 'bg-critical-bg' : '',
                ]"
                :aria-pressed="isSelected(selection, 'creature', m.creature.id)"
                @click="emit('select', { kind: 'creature', id: m.creature.id })"
              >
                <span
                  v-if="!entry.isGroup"
                  class="tabular w-8 shrink-0 text-center text-lg font-semibold"
                >
                  {{ entry.slot.initiative ?? '—' }}
                </span>
                <span class="grid min-w-0 flex-1 gap-0.5">
                  <span
                    class="truncate font-medium"
                    :class="m.health.state === 'defeated' ? 'text-muted line-through' : ''"
                  >
                    {{ m.creature.dmLabel }}
                  </span>
                  <span class="truncate text-xs text-muted">
                    {{ m.creature.publicLabel }}
                    <template v-if="m.nickname"> · “{{ m.nickname }}”</template>
                    <template v-if="m.creature.allegiance === 'ally'"> · Ally</template>
                  </span>
                  <HpBar :health="m.health" compact />
                </span>
                <span class="flex shrink-0 flex-col items-end gap-1">
                  <template v-if="!entry.isGroup">
                    <StatusBadge v-if="entry.isCurrent" status="current" label="Now" />
                    <StatusBadge v-else-if="entry.isNext" status="next" label="Next" />
                  </template>
                  <span
                    v-if="m.hidden"
                    class="inline-flex items-center gap-1 text-xs text-muted"
                    title="Hidden from players"
                  >
                    <EyeOff class="size-3.5" aria-hidden="true" />Hidden
                  </span>
                  <span
                    v-if="m.concentrating"
                    class="inline-flex items-center gap-1 text-xs text-highlight"
                  >
                    <Sparkles class="size-3.5" aria-hidden="true" />Conc.
                  </span>
                  <span
                    v-if="m.health.state === 'zero'"
                    class="inline-flex items-center gap-1 text-xs text-critical"
                  >
                    <TriangleAlert class="size-3.5" aria-hidden="true" />Confirm
                  </span>
                  <span
                    v-if="m.health.state === 'defeated'"
                    class="inline-flex items-center gap-1 text-xs text-muted"
                  >
                    <Skull class="size-3.5" aria-hidden="true" />Defeated
                  </span>
                </span>
              </button>
            </li>
          </ul>
        </div>
      </li>
    </ol>
    <p class="sr-only">Round {{ round }}</p>
  </nav>
</template>
