<script setup lang="ts">
import { ArrowLeft, Flag, Pause, Play, Trash2 } from '@lucide/vue'
import { computed, ref, watch } from 'vue'
import BaseButton from '@/lib/ui/BaseButton.vue'
import type { DmSnapshot } from '@/schemas/contracts'
import type { FeatureToggles } from '@/schemas/features'
import { buildInitiative } from '../model/initiative'
import { useDmCommands } from '../composables/useDmCommands'
import { useDmConsoleStore } from '../store'
import ConfirmDialog from './ConfirmDialog.vue'
import OverrideCreatures from './OverrideCreatures.vue'

/**
 * Separate Overrides surface (replaces the workspace; never a third column). Rare corrections
 * grouped by initiative, creatures, players, features and lifecycle. Routine actions stay on the
 * main screen. Closing returns to the unchanged combat inspection.
 */
const props = defineProps<{ snapshot: DmSnapshot; disabledReason: string | undefined }>()
const emit = defineEmits<{ togglePause: [] }>()
const store = useDmConsoleStore()
const { run, isBusy } = useDmCommands()

const state = computed(() => props.snapshot.state)
const live = computed(() => state.value.status === 'active' || state.value.status === 'paused')
const writable = computed(() => props.disabledReason === undefined)
const entries = computed(() => buildInitiative(props.snapshot).entries)
const field =
  'min-h-touch rounded-control border border-line bg-canvas px-2 text-ink disabled:opacity-50'
const occurrence = computed(() => state.value.turn?.occurrenceId ?? null)

// ---- Turn & round ----------------------------------------------------------------------------
const roundDraft = ref('')
const turnSlot = ref('')
watch(
  () => state.value.round,
  (r) => (roundDraft.value = String(r)),
  { immediate: true },
)
function setRound() {
  const n = Number(roundDraft.value)
  if (!occurrence.value || !Number.isInteger(n) || n < 1 || n > 1000) return
  void run(
    'round.set',
    { kind: 'round.set', expectedTurnOccurrenceId: occurrence.value, round: n },
    `Round set to ${n}`,
  )
}
function selectTurn() {
  if (!occurrence.value || !turnSlot.value) return
  void run(
    'turn.select',
    { kind: 'turn.select', expectedTurnOccurrenceId: occurrence.value, slotId: turnSlot.value },
    'Current turn changed',
  )
}

// ---- Initiative ----------------------------------------------------------------------------
const initDrafts = ref<Record<string, { initiative: string; tiebreak: string }>>({})
watch(
  entries,
  (list) => {
    initDrafts.value = Object.fromEntries(
      list.map((e) => [
        e.slot.id,
        { initiative: e.slot.initiative?.toString() ?? '', tiebreak: String(e.slot.tiebreak) },
      ]),
    )
  },
  { immediate: true },
)
function saveInitiative(slotId: string, label: string) {
  const d = initDrafts.value[slotId]
  if (!d) return
  const init = d.initiative.trim() === '' ? null : Number(d.initiative)
  const tb = Number(d.tiebreak)
  if (init !== null && (!Number.isInteger(init) || init < -20 || init > 100)) return
  if (!Number.isInteger(tb) || tb < 0 || tb > 1000) return
  void run(
    `init:${slotId}`,
    { kind: 'initiative.set', slotId, initiative: init, tiebreak: tb },
    `${label} initiative saved`,
  )
}

// ---- Seats ---------------------------------------------------------------------------------
const releaseId = ref<string | null>(null)
const releaseOpen = computed({
  get: () => releaseId.value !== null,
  set: (v) => {
    if (!v) releaseId.value = null
  },
})
const releaseName = computed(
  () => state.value.participants.find((p) => p.id === releaseId.value)?.displayName ?? '',
)
async function releaseSeat() {
  if (!releaseId.value) return
  const ok = await run(
    `seat:${releaseId.value}`,
    { kind: 'seat.release', participantId: releaseId.value },
    `${releaseName.value}'s seat released`,
  )
  if (ok) releaseId.value = null
}

// ---- Features ---------------------------------------------------------------------------------
function setFeature(patch: Partial<FeatureToggles>, label: string) {
  void run('features', { kind: 'features.set', patch }, label)
}

// ---- Award -----------------------------------------------------------------------------------
const awardParticipant = ref(state.value.award?.participantId ?? '')
const awardCreature = ref(state.value.award?.creatureId ?? '')
function saveAward() {
  void run(
    'award',
    {
      kind: 'award.set',
      award: awardParticipant.value
        ? {
            participantId: awardParticipant.value,
            ...(awardCreature.value ? { creatureId: awardCreature.value } : {}),
          }
        : null,
    },
    awardParticipant.value ? 'Make Your Mark saved' : 'Award cleared',
  )
}

// ---- Lifecycle ---------------------------------------------------------------------------------
const endOpen = ref(false)
const abandonOpen = ref(false)
const finishAnyway = ref(false)
const unresolved = computed(
  () =>
    state.value.ledger.filter((e) => e.kind === 'damage' && e.status === 'pending').length +
    state.value.prompts.filter((p) => p.status === 'open' || p.status === 'deferred').length,
)
async function endEncounter() {
  const ok = await run(
    'end',
    {
      kind: 'encounter.end',
      confirm: true,
      ...(finishAnyway.value ? { finishWithUnresolved: true } : {}),
    },
    'Encounter completed',
  )
  if (ok) endOpen.value = false
}
async function abandon() {
  const ok = await run(
    'abandon',
    { kind: 'encounter.abandon', confirm: true },
    'Encounter abandoned',
  )
  if (ok) abandonOpen.value = false
}
</script>

<template>
  <div class="grid content-start gap-5" data-testid="overrides">
    <header class="flex flex-wrap items-center gap-3">
      <h2 class="text-2xl">Overrides</h2>
      <p class="text-sm text-muted">
        Corrections create new history; nothing is silently rewritten.
      </p>
      <BaseButton class="ml-auto" @click="store.overridesOpen = false">
        <ArrowLeft class="size-4" aria-hidden="true" />Back to combat
      </BaseButton>
    </header>

    <section v-if="live" class="grid gap-3" aria-labelledby="ov-turn">
      <h3 id="ov-turn" class="text-lg text-highlight">Turn and round</h3>
      <div class="flex flex-wrap items-end gap-4">
        <form class="flex items-end gap-2" @submit.prevent="setRound">
          <label class="grid gap-1 text-sm">
            Round
            <input v-model="roundDraft" inputmode="numeric" :class="[field, 'tabular w-20']" />
          </label>
          <BaseButton type="submit" :disabled="!writable">Set round</BaseButton>
        </form>
        <form class="flex flex-wrap items-end gap-2" @submit.prevent="selectTurn">
          <label class="grid gap-1 text-sm">
            Make it this combatant's turn
            <select v-model="turnSlot" :class="field">
              <option value="" disabled>Choose</option>
              <option v-for="e in entries" :key="e.slot.id" :value="e.slot.id">
                {{ e.slot.initiative ?? '—' }} · {{ e.label }}{{ e.canAct ? '' : ' (defeated)' }}
              </option>
            </select>
          </label>
          <BaseButton type="submit" :disabled="!writable || !turnSlot">Set current turn</BaseButton>
        </form>
      </div>
      <p class="text-xs text-muted">
        Changing the turn starts a new turn occurrence. Resources are not reset and earlier turns
        are not undone.
      </p>
    </section>

    <section class="grid gap-2" aria-labelledby="ov-init">
      <h3 id="ov-init" class="text-lg text-highlight">Initiative and ties</h3>
      <p class="text-xs text-muted">Equal totals act in tie order, lowest first.</p>
      <ul class="grid gap-1">
        <li
          v-for="e in entries"
          :key="e.slot.id"
          class="flex flex-wrap items-end gap-2 rounded-control bg-surface px-2 py-1"
        >
          <span class="min-w-48 flex-1 self-center">{{ e.label }}</span>
          <template v-if="initDrafts[e.slot.id]">
            <label class="grid gap-0.5 text-xs text-muted">
              Initiative
              <input
                v-model="initDrafts[e.slot.id]!.initiative"
                inputmode="numeric"
                :class="[field, 'tabular w-20 text-base']"
              />
            </label>
            <label class="grid gap-0.5 text-xs text-muted">
              Tie order
              <input
                v-model="initDrafts[e.slot.id]!.tiebreak"
                inputmode="numeric"
                :class="[field, 'tabular w-20 text-base']"
              />
            </label>
          </template>
          <BaseButton
            :disabled="!writable"
            :loading="isBusy(`init:${e.slot.id}`)"
            @click="saveInitiative(e.slot.id, e.label)"
          >
            Save
          </BaseButton>
        </li>
      </ul>
    </section>

    <section class="grid gap-2" aria-labelledby="ov-creatures">
      <h3 id="ov-creatures" class="text-lg text-highlight">Creatures</h3>
      <OverrideCreatures
        :state="state"
        :initial-creature-id="
          store.inspection.selection?.kind === 'creature' ? store.inspection.selection.id : null
        "
        :disabled-reason="disabledReason"
      />
    </section>

    <section class="grid gap-2" aria-labelledby="ov-players">
      <h3 id="ov-players" class="text-lg text-highlight">Player seats</h3>
      <ul class="grid gap-1">
        <li
          v-for="p in state.participants"
          :key="p.id"
          class="flex flex-wrap items-center gap-2 rounded-control bg-surface px-2 py-1"
        >
          <span class="flex-1">{{ p.displayName }}</span>
          <span class="text-sm text-muted">
            {{ snapshot.seats.find((s) => s.participantId === p.id)?.claimed ? 'Claimed' : 'Open' }}
          </span>
          <BaseButton
            variant="ghost"
            :disabled="!writable || !snapshot.seats.find((s) => s.participantId === p.id)?.claimed"
            @click="releaseId = p.id"
          >
            Release seat…
          </BaseButton>
        </li>
      </ul>
    </section>

    <section class="grid gap-2" aria-labelledby="ov-features">
      <h3 id="ov-features" class="text-lg text-highlight">Player features</h3>
      <ul class="grid gap-1">
        <li
          v-for="f in [
            { key: 'collaboration', label: 'Shared player intel and nicknames' },
            { key: 'suggestions', label: 'Action suggestions' },
            { key: 'recap', label: 'Victory recap' },
            { key: 'makeYourMark', label: 'Make Your Mark award' },
          ] as const"
          :key="f.key"
        >
          <label class="flex min-h-touch items-center gap-2">
            <input
              type="checkbox"
              class="size-5 accent-primary"
              :checked="state.features[f.key]"
              :disabled="!writable || state.status === 'completed' || state.status === 'abandoned'"
              @change="
                setFeature(
                  { [f.key]: ($event.target as HTMLInputElement).checked },
                  `${f.label} ${($event.target as HTMLInputElement).checked ? 'on' : 'off'}`,
                )
              "
            />
            {{ f.label }}
          </label>
        </li>
        <li>
          <label class="flex min-h-touch items-center gap-2">
            <input
              type="checkbox"
              class="size-5 accent-primary"
              :checked="state.features.playerTimer === 'elapsed'"
              :disabled="!writable"
              @change="
                setFeature(
                  { playerTimer: ($event.target as HTMLInputElement).checked ? 'elapsed' : 'off' },
                  'Player timer updated',
                )
              "
            />
            Player elapsed-turn timer
          </label>
        </li>
      </ul>
    </section>

    <section v-if="state.features.makeYourMark" class="grid gap-2" aria-labelledby="ov-award">
      <h3 id="ov-award" class="text-lg text-highlight">Make Your Mark (optional)</h3>
      <form class="flex flex-wrap items-end gap-2" @submit.prevent="saveAward">
        <label class="grid gap-1 text-sm">
          Player
          <select v-model="awardParticipant" :class="field" data-testid="award-participant">
            <option value="">No award</option>
            <option v-for="p in state.participants" :key="p.id" :value="p.id">
              {{ p.displayName }}
            </option>
          </select>
        </label>
        <label class="grid gap-1 text-sm">
          Creature (optional)
          <select v-model="awardCreature" :class="field" :disabled="!awardParticipant">
            <option value="">None</option>
            <option v-for="c in state.creatures" :key="c.id" :value="c.id">{{ c.dmLabel }}</option>
          </select>
        </label>
        <BaseButton type="submit" :disabled="!writable">Save award</BaseButton>
      </form>
    </section>

    <section v-if="live || state.status === 'lobby'" class="grid gap-2" aria-labelledby="ov-life">
      <h3 id="ov-life" class="text-lg text-highlight">Encounter</h3>
      <div class="flex flex-wrap gap-2">
        <BaseButton
          v-if="live"
          :loading="isBusy('lifecycle')"
          :disabled="!writable"
          @click="emit('togglePause')"
        >
          <template v-if="state.status === 'paused'">
            <Play class="size-4" aria-hidden="true" />Resume
          </template>
          <template v-else><Pause class="size-4" aria-hidden="true" />Pause</template>
        </BaseButton>
        <BaseButton v-if="live" variant="primary" :disabled="!writable" @click="endOpen = true">
          <Flag class="size-4" aria-hidden="true" />End encounter…
        </BaseButton>
        <BaseButton variant="danger" :disabled="!writable" @click="abandonOpen = true">
          <Trash2 class="size-4" aria-hidden="true" />Abandon…
        </BaseButton>
      </div>
    </section>

    <ConfirmDialog
      v-model:open="releaseOpen"
      :title="`Release ${releaseName}'s seat?`"
      description="Their device loses access immediately. They can rejoin with the join code."
      confirm-label="Release seat"
      :busy="releaseId !== null && isBusy(`seat:${releaseId}`)"
      :disabled-reason="disabledReason"
      @confirm="releaseSeat"
    />
    <ConfirmDialog
      v-model:open="endOpen"
      title="End this encounter?"
      description="Marks the fight complete. Players see the recap if it is enabled."
      confirm-label="End encounter"
      :danger="false"
      :busy="isBusy('end')"
      :disabled-reason="
        disabledReason ??
        (unresolved > 0 && !finishAnyway
          ? 'Resolve the open items or choose to finish anyway.'
          : undefined)
      "
      @confirm="endEncounter"
    >
      <div v-if="unresolved > 0" class="grid gap-2 rounded-control border border-attention p-2">
        <p class="text-sm text-attention">
          {{ unresolved }} unresolved {{ unresolved === 1 ? 'item' : 'items' }} (pending damage or
          prompts).
        </p>
        <label class="flex min-h-touch items-center gap-2 text-sm">
          <input v-model="finishAnyway" type="checkbox" class="size-5 accent-primary" />
          Finish anyway
        </label>
      </div>
    </ConfirmDialog>
    <ConfirmDialog
      v-model:open="abandonOpen"
      title="Abandon this encounter?"
      description="Stops the run without a completed result. This cannot be undone."
      confirm-label="Abandon encounter"
      :busy="isBusy('abandon')"
      :disabled-reason="disabledReason"
      @confirm="abandon"
    />
  </div>
</template>
