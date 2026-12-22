<script setup lang="ts">
import { Copy, EyeOff, Swords, Trash2, UserPlus } from '@lucide/vue'
import { computed, ref, watch } from 'vue'
import BaseButton from '@/lib/ui/BaseButton.vue'
import StatusBadge from '@/lib/ui/StatusBadge.vue'
import ConfirmDialog from '../components/ConfirmDialog.vue'
import { useDmCommands } from '../composables/useDmCommands'
import { useLiveEncounter } from '../composables/useLiveEncounter'
import { buildInitiative, lobbyReadiness, type EntryView } from '../model/initiative'
import { useDmConsoleStore } from '../store'

/**
 * DM lobby: share the join code, watch players submit initiative, fill in the rest, break ties,
 * then Begin Combat. Values are physical totals rolled at the table; nothing is rolled here.
 */
const { dm, wrongRole, snapshots } = useLiveEncounter('lobby')
const store = useDmConsoleStore()
const { run, isBusy, blockedReason } = useDmCommands()

const state = computed(() => dm.value?.state ?? null)
const view = computed(() => (dm.value ? buildInitiative(dm.value) : null))
const readiness = computed(() => (view.value ? lobbyReadiness(view.value) : null))
const tiedSlotIds = computed(
  () => new Set(readiness.value?.ties.flat().map((e) => e.slot.id) ?? []),
)
const writable = computed(() => blockedReason.value === undefined)
const field =
  'min-h-touch rounded-control border border-line bg-canvas px-2 text-ink disabled:opacity-50'

// ---- Join code (plaintext is only available right after Start encounter) ---------------------
const joinCode = ref<string | null>(
  typeof history.state?.joinCode === 'string' ? (history.state.joinCode as string) : null,
)
const joinUrl = computed(() =>
  joinCode.value ? `${location.origin}/join/${encodeURIComponent(joinCode.value)}` : null,
)
const copied = ref(false)
async function copyLink() {
  if (!joinUrl.value) return
  try {
    await navigator.clipboard.writeText(joinUrl.value)
    copied.value = true
  } catch {
    store.notify('error', 'Copy failed. Select the link and copy it manually.')
  }
}

// ---- Initiative drafts ------------------------------------------------------------------------
const drafts = ref<Record<string, { initiative: string; tiebreak: string }>>({})
const errors = ref<Record<string, string>>({})
watch(
  () => view.value?.entries,
  (entries) => {
    const nextDrafts: typeof drafts.value = {}
    for (const e of entries ?? []) {
      nextDrafts[e.slot.id] = {
        initiative: e.slot.initiative?.toString() ?? '',
        tiebreak: String(e.slot.tiebreak),
      }
    }
    drafts.value = nextDrafts
  },
  { immediate: true },
)

function save(entry: EntryView) {
  const d = drafts.value[entry.slot.id]
  if (!d) return
  const raw = d.initiative.trim()
  const init = raw === '' ? null : Number(raw)
  const tb = Number(d.tiebreak)
  if (init !== null && (!Number.isInteger(init) || init < -20 || init > 100)) {
    errors.value = { ...errors.value, [entry.slot.id]: 'Whole number from -20 to 100.' }
    return
  }
  if (!Number.isInteger(tb) || tb < 0 || tb > 1000) {
    errors.value = { ...errors.value, [entry.slot.id]: 'Tie order is a whole number from 0.' }
    return
  }
  const { [entry.slot.id]: _cleared, ...rest } = errors.value
  errors.value = rest
  if (init === entry.slot.initiative && tb === entry.slot.tiebreak) return
  void run(
    `init:${entry.slot.id}`,
    {
      kind: 'initiative.set',
      slotId: entry.slot.id,
      initiative: init,
      ...(tb !== entry.slot.tiebreak ? { tiebreak: tb } : {}),
    },
    `${entry.label} initiative`,
  )
}

const sourceLabel = (e: EntryView) =>
  ({ player: 'Player', dm: 'DM', prepared: 'Prepared' })[e.slot.initiativeSource ?? 'dm'] ?? ''

// ---- Temporary PC, seats, begin, abandon ------------------------------------------------------
const tempName = ref('')
async function addTemp() {
  const name = tempName.value.trim()
  if (!name) return
  const ok = await run(
    'temp-pc',
    { kind: 'participant.add_temporary', displayName: name },
    `${name} added`,
  )
  if (ok) tempName.value = ''
}

const releaseId = ref<string | null>(null)
const releaseOpen = computed({
  get: () => releaseId.value !== null,
  set: (v) => {
    if (!v) releaseId.value = null
  },
})
const releaseName = computed(
  () => state.value?.participants.find((p) => p.id === releaseId.value)?.displayName ?? '',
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

const beginReason = computed(() => {
  if (blockedReason.value) return blockedReason.value
  const r = readiness.value
  if (!r) return 'Loading…'
  if (!r.ready) return `Waiting for initiative: ${r.missing.map((e) => e.label).join(', ')}.`
  return undefined
})
function begin() {
  void run('begin', { kind: 'combat.begin' }, 'Combat started')
}

const abandonOpen = ref(false)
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
  <div class="grid w-full max-w-5xl gap-4" data-testid="dm-lobby">
    <p v-if="wrongRole" role="alert" class="text-critical">This view is for the encounter owner.</p>
    <div v-else-if="!dm && snapshots.error" role="alert" class="grid justify-items-start gap-2">
      <p class="text-critical">Could not load the encounter: {{ snapshots.error.message }}</p>
      <BaseButton @click="snapshots.refresh()">Try again</BaseButton>
    </div>
    <p v-else-if="!state || !view || !readiness" role="status" class="text-muted">
      Loading encounter…
    </p>

    <template v-else>
      <header class="flex flex-wrap items-end gap-3">
        <div class="grid gap-1">
          <h1 class="text-2xl">{{ state.name }}</h1>
          <p class="text-muted">
            Collect initiative, then begin combat.
            <span class="tabular">
              {{ readiness.submittedPlayers }} of {{ readiness.totalPlayers }} players submitted.
            </span>
          </p>
        </div>
        <div class="ml-auto grid justify-items-end gap-1">
          <BaseButton
            variant="primary"
            :disabled="beginReason !== undefined"
            :disabled-reason="beginReason"
            :loading="isBusy('begin')"
            data-testid="begin-combat"
            @click="begin"
          >
            <Swords class="size-4" aria-hidden="true" />Begin combat
          </BaseButton>
          <p
            v-if="beginReason"
            class="max-w-sm text-right text-sm text-muted"
            data-testid="begin-reason"
          >
            {{ beginReason }}
          </p>
        </div>
      </header>

      <div
        v-if="store.feedback"
        :key="store.feedback.id"
        :role="store.feedback.tone === 'error' ? 'alert' : 'status'"
        class="flex flex-wrap items-center gap-2 rounded-control px-2 py-1 text-sm"
        :class="store.feedback.tone === 'error' ? 'bg-critical-bg text-critical' : 'text-muted'"
      >
        <span class="flex-1">{{ store.feedback.text }}</span>
        <BaseButton v-if="store.feedback.retry" @click="store.feedback.retry?.()">Retry</BaseButton>
      </div>

      <section
        class="grid gap-2 rounded-panel border border-line bg-surface p-4"
        aria-labelledby="join-h"
      >
        <h2 id="join-h" class="text-lg">Player join</h2>
        <template v-if="joinCode && joinUrl">
          <p class="flex flex-wrap items-center gap-3">
            <span class="text-sm text-muted">Code</span>
            <span class="tabular font-heading text-3xl tracking-widest" data-testid="join-code">
              {{ joinCode }}
            </span>
          </p>
          <p class="flex flex-wrap items-center gap-2">
            <a :href="joinUrl" class="break-all text-highlight underline">{{ joinUrl }}</a>
            <BaseButton variant="ghost" @click="copyLink">
              <Copy class="size-4" aria-hidden="true" />{{ copied ? 'Copied' : 'Copy link' }}
            </BaseButton>
          </p>
          <p class="text-xs text-muted">
            Shown once. Only a hash is stored, so note it now if players still need to join.
          </p>
        </template>
        <p v-else class="text-sm text-muted">
          The join code was shown when the encounter started and is not stored in readable form.
          Players who already joined keep their seats.
        </p>
      </section>

      <section class="grid gap-2" aria-labelledby="init-h">
        <div class="flex flex-wrap items-baseline gap-3">
          <h2 id="init-h" class="text-lg">Initiative</h2>
          <p class="text-sm text-muted">
            Sorted preview. Equal totals act in tie order, lowest first.
          </p>
        </div>
        <div class="overflow-x-auto rounded-panel border border-line">
          <table class="w-full min-w-[36rem] text-left">
            <thead class="bg-surface text-sm text-muted">
              <tr>
                <th scope="col" class="px-3 py-2">Combatant</th>
                <th scope="col" class="px-3 py-2">Initiative</th>
                <th scope="col" class="px-3 py-2">Tie order</th>
                <th scope="col" class="px-3 py-2">Status</th>
                <th scope="col" class="px-3 py-2"><span class="sr-only">Actions</span></th>
              </tr>
            </thead>
            <tbody>
              <tr
                v-for="e in view.entries"
                :key="e.slot.id"
                class="border-t border-line"
                data-testid="lobby-row"
              >
                <th scope="row" class="px-3 py-2 font-normal">
                  <span class="flex flex-wrap items-center gap-2">
                    {{ e.label }}
                    <EyeOff
                      v-if="e.anyHidden"
                      class="size-4 text-muted"
                      :aria-label="e.allHidden ? 'Hidden from players' : 'Some hidden from players'"
                    />
                    <span v-if="e.participant?.kind === 'temp_pc'" class="text-xs text-muted">
                      Temporary
                    </span>
                  </span>
                </th>
                <td class="px-3 py-2">
                  <input
                    v-if="drafts[e.slot.id]"
                    v-model="drafts[e.slot.id]!.initiative"
                    inputmode="numeric"
                    :aria-label="`${e.label} initiative`"
                    :aria-invalid="errors[e.slot.id] ? true : undefined"
                    :disabled="!writable"
                    :class="[field, 'tabular w-20']"
                    data-testid="lobby-initiative"
                    @change="save(e)"
                    @keydown.enter.prevent="save(e)"
                  />
                  <p v-if="errors[e.slot.id]" class="text-xs text-critical">
                    {{ errors[e.slot.id] }}
                  </p>
                </td>
                <td class="px-3 py-2">
                  <input
                    v-if="drafts[e.slot.id] && tiedSlotIds.has(e.slot.id)"
                    v-model="drafts[e.slot.id]!.tiebreak"
                    inputmode="numeric"
                    :aria-label="`${e.label} tie order`"
                    :disabled="!writable"
                    :class="[field, 'tabular w-16']"
                    @change="save(e)"
                    @keydown.enter.prevent="save(e)"
                  />
                  <span v-else class="text-sm text-muted">—</span>
                </td>
                <td class="px-3 py-2 text-sm">
                  <StatusBadge v-if="e.slot.initiative === null" status="pending" label="Waiting" />
                  <span v-else class="text-muted">{{ sourceLabel(e) }}</span>
                  <span v-if="tiedSlotIds.has(e.slot.id)" class="ml-2 text-attention">Tie</span>
                </td>
                <td class="px-3 py-2 text-right">
                  <BaseButton
                    v-if="e.kind === 'participant' && e.seatClaimed"
                    variant="ghost"
                    :disabled="!writable"
                    @click="releaseId = e.participant?.id ?? null"
                  >
                    Release seat…
                  </BaseButton>
                  <span v-else-if="e.kind === 'participant'" class="text-sm text-muted">
                    Seat open
                  </span>
                </td>
              </tr>
            </tbody>
          </table>
        </div>
      </section>

      <form class="flex flex-wrap items-end gap-2" @submit.prevent="addTemp">
        <label class="grid gap-1 text-sm">
          Add a temporary player character
          <input v-model="tempName" maxlength="120" :class="field" placeholder="John LastName" />
        </label>
        <BaseButton
          type="submit"
          :disabled="!writable || !tempName.trim()"
          :loading="isBusy('temp-pc')"
        >
          <UserPlus class="size-4" aria-hidden="true" />Add
        </BaseButton>
      </form>

      <div class="flex flex-wrap items-center gap-3 border-t border-line pt-4">
        <BaseButton
          variant="danger"
          class="ml-auto"
          :disabled="!writable"
          @click="abandonOpen = true"
        >
          <Trash2 class="size-4" aria-hidden="true" />Abandon…
        </BaseButton>
      </div>

      <ConfirmDialog
        v-model:open="releaseOpen"
        :title="`Release ${releaseName}'s seat?`"
        description="Their device loses access immediately. They can rejoin with the join code."
        confirm-label="Release seat"
        :busy="releaseId !== null && isBusy(`seat:${releaseId}`)"
        :disabled-reason="blockedReason"
        @confirm="releaseSeat"
      />
      <ConfirmDialog
        v-model:open="abandonOpen"
        title="Abandon this encounter?"
        description="Stops the run before combat. This cannot be undone."
        confirm-label="Abandon encounter"
        :busy="isBusy('abandon')"
        :disabled-reason="blockedReason"
        @confirm="abandon"
      />
    </template>
  </div>
</template>
