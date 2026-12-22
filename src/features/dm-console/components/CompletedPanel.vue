<script setup lang="ts">
import { Archive, Trophy } from '@lucide/vue'
import { computed, ref } from 'vue'
import { RouterLink } from 'vue-router'
import BaseButton from '@/lib/ui/BaseButton.vue'
import type { LiveStateV1 } from '@/schemas/live-state'
import { useDmCommands } from '../composables/useDmCommands'

/** Post-combat summary: outcome, optional Make Your Mark award and keep/discard of the run. */
const props = defineProps<{ state: LiveStateV1; disabledReason: string | undefined }>()
const { run, isBusy } = useDmCommands()
const writable = computed(() => props.disabledReason === undefined)

const defeated = computed(() => props.state.creatures.filter((c) => c.defeat === 'confirmed'))
const standing = computed(() => props.state.creatures.filter((c) => c.defeat !== 'confirmed'))
const hits = computed(
  () => props.state.ledger.filter((e) => e.kind === 'damage' && e.status === 'resolved').length,
)
const awardName = computed(() => {
  const a = props.state.award
  if (!a) return null
  const p = props.state.participants.find((x) => x.id === a.participantId)?.displayName
  const c = a.creatureId ? props.state.creatures.find((x) => x.id === a.creatureId)?.dmLabel : null
  return c ? `${p} (${c})` : (p ?? null)
})

const awardParticipant = ref(props.state.award?.participantId ?? '')
const field =
  'min-h-touch rounded-control border border-line bg-canvas px-2 text-ink disabled:opacity-50'
function saveAward() {
  void run(
    'award',
    {
      kind: 'award.set',
      award: awardParticipant.value ? { participantId: awardParticipant.value } : null,
    },
    awardParticipant.value ? 'Make Your Mark saved' : 'Award cleared',
  )
}
function keep(value: boolean) {
  void run(
    'keep',
    { kind: 'encounter.keep', keep: value },
    value ? 'Kept in history' : 'Marked for cleanup',
  )
}
</script>

<template>
  <section class="grid max-w-3xl content-start gap-4 p-4" data-testid="completed">
    <h2 class="text-2xl">
      {{ state.status === 'abandoned' ? 'Encounter abandoned' : 'Encounter complete' }}
    </h2>
    <dl class="tabular grid grid-cols-2 gap-3 sm:grid-cols-4">
      <div class="rounded-panel bg-surface p-3">
        <dt class="text-sm text-muted">Rounds</dt>
        <dd class="text-2xl">{{ state.round }}</dd>
      </div>
      <div class="rounded-panel bg-surface p-3">
        <dt class="text-sm text-muted">Defeated</dt>
        <dd class="text-2xl">{{ defeated.length }}</dd>
      </div>
      <div class="rounded-panel bg-surface p-3">
        <dt class="text-sm text-muted">Still standing</dt>
        <dd class="text-2xl">{{ standing.length }}</dd>
      </div>
      <div class="rounded-panel bg-surface p-3">
        <dt class="text-sm text-muted">Hits applied</dt>
        <dd class="text-2xl">{{ hits }}</dd>
      </div>
    </dl>

    <div
      v-if="state.features.makeYourMark && state.status === 'completed'"
      class="grid gap-2 rounded-panel border border-line p-3"
    >
      <h3 class="flex items-center gap-2 text-lg">
        <Trophy class="size-5 text-highlight" aria-hidden="true" />Make Your Mark (optional)
      </h3>
      <p v-if="awardName" class="text-sm">Awarded to {{ awardName }}.</p>
      <form class="flex flex-wrap items-end gap-2" @submit.prevent="saveAward">
        <label class="grid gap-1 text-sm">
          Player
          <select v-model="awardParticipant" :class="field">
            <option value="">No award</option>
            <option v-for="p in state.participants" :key="p.id" :value="p.id">
              {{ p.displayName }}
            </option>
          </select>
        </label>
        <BaseButton type="submit" :disabled="!writable" :loading="isBusy('award')">
          Save award
        </BaseButton>
      </form>
    </div>

    <div class="flex flex-wrap gap-2">
      <BaseButton :disabled="!writable" :loading="isBusy('keep')" @click="keep(true)">
        <Archive class="size-4" aria-hidden="true" />Keep in history
      </BaseButton>
      <RouterLink
        to="/encounters"
        class="inline-flex min-h-touch items-center rounded-control border border-line px-4 hover:bg-raised"
      >
        Back to encounters
      </RouterLink>
    </div>
  </section>
</template>
