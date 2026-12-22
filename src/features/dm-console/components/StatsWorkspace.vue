<script setup lang="ts">
import { BookOpen, Shield, Swords } from '@lucide/vue'
import { computed, ref } from 'vue'
import BaseDialog from '@/lib/ui/BaseDialog.vue'
import StatusBadge from '@/lib/ui/StatusBadge.vue'
import type { DmSnapshot } from '@/schemas/contracts'
import type { StatsMode } from '../model/inspection'
import { buildInitiative, latestNickname } from '../model/initiative'
import { healthOf } from '../model/health'
import { useDmConsoleStore } from '../store'
import CreatureHeader from './CreatureHeader.vue'
import DefenseView from './DefenseView.vue'
import FullView from './FullView.vue'
import OffenseView from './OffenseView.vue'
import ResourcePanel from './ResourcePanel.vue'

const props = defineProps<{ snapshot: DmSnapshot; disabledReason: string | undefined }>()
const store = useDmConsoleStore()

const state = computed(() => props.snapshot.state)
const selection = computed(() => store.inspection.selection)
const creature = computed(() =>
  selection.value?.kind === 'creature'
    ? (state.value.creatures.find((c) => c.id === selection.value!.id) ?? null)
    : null,
)
const def = computed(() =>
  creature.value ? (state.value.definitions[creature.value.definitionKey] ?? null) : null,
)
/** Other members sharing the inspected creature's initiative slot (shared stat block). */
const groupMates = computed(() => {
  const c = creature.value
  if (!c) return []
  const slot = state.value.slots.find((s) => s.id === c.slotId)
  if (!slot || slot.creatureIds.length < 2) return []
  return slot.creatureIds
    .map((id) => state.value.creatures.find((x) => x.id === id))
    .filter((x) => x !== undefined)
})
const participant = computed(() =>
  selection.value?.kind === 'participant'
    ? (state.value.participants.find((p) => p.id === selection.value!.id) ?? null)
    : null,
)
const participantEntry = computed(() =>
  participant.value
    ? buildInitiative(props.snapshot).entries.find(
        (e) => e.participant?.id === participant.value!.id,
      )
    : undefined,
)

const modes: { value: StatsMode; label: string; key: string; icon: typeof Swords }[] = [
  { value: 'offense', label: 'Offense', key: '1', icon: Swords },
  { value: 'defense', label: 'Defense', key: '2', icon: Shield },
  { value: 'full', label: 'Full', key: '3', icon: BookOpen },
]

const intelOpen = ref(false)
const intel = computed(() => {
  const c = creature.value
  const collab = props.snapshot.collab
  if (!c || !collab) return null
  return {
    intel: collab.intel.find((i) => i.creaturePublicId === c.publicId) ?? null,
    journal: collab.journal.filter((j) => j.creaturePublicId === c.publicId),
    names: collab.nicknameEvents.filter((n) => n.creaturePublicId === c.publicId),
  }
})
const participantName = (id: string) =>
  state.value.participants.find((p) => p.id === id)?.displayName ?? 'Player'
</script>

<template>
  <div class="grid content-start gap-3">
    <template v-if="creature && def">
      <CreatureHeader
        :state="state"
        :def="def"
        :creature="creature"
        :nickname="latestNickname(snapshot, creature.publicId)"
        :disabled-reason="disabledReason"
        :intel-available="intel !== null"
        @intel="intelOpen = true"
      />

      <div
        v-if="groupMates.length"
        role="group"
        aria-label="Shared stat block: choose an individual"
        class="flex flex-wrap gap-1"
      >
        <button
          v-for="m in groupMates"
          :key="m.id"
          type="button"
          class="tabular inline-flex min-h-touch items-center gap-2 rounded-control border px-3 text-sm"
          :class="
            m.id === creature.id
              ? 'border-highlight bg-raised text-ink'
              : 'border-line text-muted hover:bg-raised'
          "
          :aria-pressed="m.id === creature.id"
          @click="store.select({ kind: 'creature', id: m.id })"
        >
          {{ m.dmLabel }}
          <span :class="healthOf(m).state === 'defeated' ? 'line-through' : ''">
            {{ m.hp.current }}/{{ m.hp.max }}
          </span>
        </button>
      </div>

      <div
        role="radiogroup"
        aria-label="Stat block view"
        class="inline-flex w-fit rounded-control border border-line bg-surface p-0.5"
      >
        <button
          v-for="m in modes"
          :key="m.value"
          type="button"
          role="radio"
          :aria-checked="store.inspection.mode === m.value"
          class="inline-flex min-h-touch items-center gap-1.5 rounded-control px-3 text-sm font-medium"
          :class="
            store.inspection.mode === m.value
              ? 'bg-primary text-ink'
              : 'text-muted hover:bg-raised hover:text-ink'
          "
          @click="store.setMode(m.value)"
        >
          <component :is="m.icon" class="size-4" aria-hidden="true" />
          {{ m.label }}
          <kbd class="text-xs opacity-70">{{ m.key }}</kbd>
        </button>
      </div>

      <ResourcePanel
        v-if="store.inspection.mode !== 'full'"
        :state="state"
        :def="def"
        :creature="creature"
        :disabled-reason="disabledReason"
      />

      <OffenseView
        v-if="store.inspection.mode === 'offense'"
        :state="state"
        :def="def"
        :creature="creature"
        :disabled-reason="disabledReason"
      />
      <DefenseView
        v-else-if="store.inspection.mode === 'defense'"
        :state="state"
        :def="def"
        :creature="creature"
        :disabled-reason="disabledReason"
      />
      <FullView
        v-else
        :state="state"
        :def="def"
        :creature="creature"
        :disabled-reason="disabledReason"
      />

      <p v-if="def.dmNote || creature.note" class="text-sm text-muted italic">
        Note: {{ [def.dmNote, creature.note].filter(Boolean).join(' · ') }}
      </p>

      <BaseDialog
        v-model:open="intelOpen"
        :title="`Player intel: ${creature.publicLabel}`"
        description="Shared player guesses. Not official, never verified."
      >
        <div v-if="intel" class="grid gap-3 text-sm">
          <dl v-if="intel.intel" class="grid grid-cols-[max-content_minmax(0,1fr)] gap-x-3 gap-y-1">
            <dt class="text-muted">Suspected AC</dt>
            <dd>{{ intel.intel.suspectedAc || '—' }}</dd>
            <dt class="text-muted">Guessed HP</dt>
            <dd>{{ intel.intel.guessedHp || '—' }}</dd>
            <dt class="text-muted">Bloodied?</dt>
            <dd>{{ intel.intel.believedBloodied }}</dd>
            <dt class="text-muted">Reaction used?</dt>
            <dd>{{ intel.intel.believedReactionUsed }}</dd>
            <dt class="text-muted">Observed</dt>
            <dd>{{ intel.intel.observedTraits || '—' }}</dd>
          </dl>
          <p v-else class="text-muted">No shared guesses yet.</p>
          <section v-if="intel.names.length">
            <h3 class="font-sans font-semibold">Nickname history</h3>
            <ul>
              <li v-for="n in intel.names" :key="n.id">
                “{{ n.nickname }}” · {{ participantName(n.participantId) }}
              </li>
            </ul>
          </section>
          <section v-if="intel.journal.length">
            <h3 class="font-sans font-semibold">Journal</h3>
            <ul class="grid gap-1">
              <li v-for="j in intel.journal" :key="j.id">
                {{ j.text }}
                <span class="text-muted">· {{ participantName(j.participantId) }}</span>
              </li>
            </ul>
          </section>
        </div>
      </BaseDialog>
    </template>

    <section
      v-else-if="participant && participantEntry"
      class="grid gap-2 rounded-panel border border-line bg-surface p-4"
      aria-labelledby="pc-title"
    >
      <h2 id="pc-title" class="text-2xl">{{ participant.displayName }}</h2>
      <p class="text-muted">
        {{ participant.kind === 'temp_pc' ? 'Temporary PC' : 'PC' }} · initiative
        {{ participantEntry.slot.initiative ?? 'not set' }} · seat
        {{ participantEntry.seatClaimed ? 'claimed' : 'unclaimed' }}
      </p>
      <div class="flex gap-2">
        <StatusBadge v-if="participantEntry.isCurrent" status="current" />
        <StatusBadge v-else-if="participantEntry.isNext" status="next" />
      </div>
      <p class="text-sm text-muted">No PC stats are tracked here.</p>
    </section>

    <p v-else class="rounded-panel border border-line bg-surface p-4 text-muted">
      Select a combatant in the initiative list to inspect it.
    </p>
  </div>
</template>
