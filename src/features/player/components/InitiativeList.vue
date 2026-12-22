<script setup lang="ts">
import { Play, Skull, Users } from '@lucide/vue'
import { computed } from 'vue'
import type { PlayerSnapshot } from '@/schemas/contracts'
import { initiativeRows, turnStatus, unorderedCreatures } from '../model/view'

/**
 * Left column: the initiative order exactly as projected (round 1 shows only revealed entries,
 * with no placeholders or counts for the rest) plus any visible creatures that have not acted
 * yet. Selecting a creature only changes what this player inspects; it never touches the turn.
 */
const props = defineProps<{ snapshot: PlayerSnapshot; selected: string | null }>()
const emit = defineEmits<{ select: [publicId: string] }>()

const rows = computed(() => initiativeRows(props.snapshot))
const unordered = computed(() => unorderedCreatures(props.snapshot))
const unrevealedActing = computed(() => props.snapshot.public.turn?.current.kind === 'unrevealed')
const progressive = computed(() => props.snapshot.public.orderMode === 'progressive')
const status = computed(() => turnStatus(props.snapshot))
</script>

<template>
  <nav aria-label="Initiative and combatants" class="grid content-start gap-4">
    <section aria-labelledby="init-heading" class="grid gap-2">
      <h2 id="init-heading" class="text-lg">Initiative</h2>
      <ol class="grid min-w-0 gap-1">
        <li
          v-for="row in rows"
          :key="row.entryId"
          class="min-w-0 rounded-control border px-3 py-2"
          :class="[
            row.isCurrent ? 'border-highlight bg-raised' : 'border-line bg-surface',
            row.isMe ? 'ring-1 ring-primary' : '',
          ]"
          :aria-current="row.isCurrent ? 'step' : undefined"
        >
          <div class="flex min-w-0 items-center gap-2">
            <span class="tabular w-7 shrink-0 text-right text-muted">{{ row.initiative }}</span>
            <Play
              v-if="row.isCurrent"
              class="size-4 shrink-0 text-highlight"
              aria-label="Acting now"
            />
            <template v-if="row.kind === 'participant'">
              <Users class="size-4 shrink-0 text-muted" aria-hidden="true" />
              <span class="min-w-0 truncate">{{ row.title }}</span>
              <span v-if="row.isMe" class="ml-auto shrink-0 text-sm text-highlight">You</span>
              <span
                v-if="row.isMe && status.kind === 'on_deck'"
                class="shrink-0 text-sm text-highlight"
              >
                · on deck
              </span>
            </template>
            <ul v-else class="grid min-w-0 flex-1 gap-1">
              <li v-for="c in row.creatures" :key="c.publicId">
                <button
                  type="button"
                  class="flex min-h-touch w-full items-center gap-2 rounded-control px-2 text-left hover:bg-line"
                  :class="selected === c.publicId ? 'bg-line' : ''"
                  :aria-pressed="selected === c.publicId"
                  @click="emit('select', c.publicId)"
                >
                  <Skull
                    v-if="c.defeated"
                    class="size-4 shrink-0 text-muted"
                    aria-label="Defeated"
                  />
                  <span
                    class="min-w-0 truncate"
                    :class="c.defeated ? 'text-muted line-through' : ''"
                  >
                    {{ c.name }}
                  </span>
                  <span v-if="c.allegiance === 'ally'" class="shrink-0 text-sm text-muted"
                    >ally</span
                  >
                  <span class="tabular ml-auto shrink-0 text-sm text-muted">
                    {{ c.confirmedDamage }}<span class="sr-only"> damage taken</span>
                  </span>
                </button>
              </li>
            </ul>
          </div>
        </li>
        <li
          v-if="unrevealedActing"
          class="rounded-control border border-highlight bg-raised px-3 py-2 text-muted"
          aria-current="step"
        >
          An unrevealed combatant is acting.
        </li>
      </ol>
      <p v-if="progressive" class="text-sm text-muted">
        More of the order appears as combatants take their first turn.
      </p>
      <p v-if="rows.length === 0 && !unrevealedActing" class="text-sm text-muted">
        The order appears once combat begins.
      </p>
    </section>

    <section v-if="unordered.length" aria-labelledby="field-heading" class="grid gap-2">
      <h2 id="field-heading" class="text-lg">On the battlefield</h2>
      <ul class="grid gap-1">
        <li v-for="c in unordered" :key="c.publicId">
          <button
            type="button"
            class="flex min-h-touch w-full items-center gap-2 rounded-control border border-line bg-surface px-3 text-left hover:bg-raised"
            :class="selected === c.publicId ? 'border-highlight bg-raised' : ''"
            :aria-pressed="selected === c.publicId"
            @click="emit('select', c.publicId)"
          >
            <Skull v-if="c.defeated" class="size-4 shrink-0 text-muted" aria-label="Defeated" />
            <span class="min-w-0 truncate" :class="c.defeated ? 'text-muted line-through' : ''">
              {{ c.name }}
            </span>
            <span v-if="c.allegiance === 'ally'" class="shrink-0 text-sm text-muted">ally</span>
            <span class="tabular ml-auto shrink-0 text-sm text-muted">
              {{ c.confirmedDamage }}<span class="sr-only"> damage taken</span>
            </span>
          </button>
        </li>
      </ul>
    </section>
  </nav>
</template>
