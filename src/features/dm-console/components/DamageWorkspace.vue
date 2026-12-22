<script setup lang="ts">
import { Hourglass, PencilLine, Undo2 } from '@lucide/vue'
import { computed, ref, watch } from 'vue'
import BaseButton from '@/lib/ui/BaseButton.vue'
import BaseDialog from '@/lib/ui/BaseDialog.vue'
import StatusBadge from '@/lib/ui/StatusBadge.vue'
import type { DmSnapshot } from '@/schemas/contracts'
import type { DamageEntry } from '@/schemas/damage'
import type { Prompt } from '@/schemas/prompts'
import { buildHistory, buildPending, formatClock, type PendingView } from '../model/damage'
import { isUnresolved } from '../model/prompts'
import { useDmCommands } from '../composables/useDmCommands'
import { useDmConsoleStore } from '../store'
import DamageCart, { type CartRow } from './DamageCart.vue'

/**
 * Damage tab: pending decisions first, then the private, attributable ledger. Ordinary damage
 * was already applied silently by the server; nothing here recomputes it.
 */
const props = defineProps<{ snapshot: DmSnapshot; disabledReason: string | undefined }>()
const store = useDmConsoleStore()
const { run, isBusy } = useDmCommands()

const state = computed(() => props.snapshot.state)
const pending = computed(() => buildPending(state.value))
const history = computed(() => buildHistory(state.value))
const reviews = computed(() =>
  state.value.prompts.filter(
    (p): p is Extract<Prompt, { kind: 'correction_review' }> =>
      p.kind === 'correction_review' && isUnresolved(p),
  ),
)
const writable = computed(() => props.disabledReason === undefined)

function conditionalText(p: PendingView, optionId: string): string | null {
  const target = state.value.creatures.find((c) => c.id === p.entry.targetId)
  const def = target ? state.value.definitions[target.definitionKey] : undefined
  return def?.defenses.conditional?.find((d) => d.id === optionId)?.text ?? null
}

function resolve(p: PendingView, optionId: string) {
  const resolution =
    optionId === 'normal'
      ? ({ kind: 'apply_normal' } as const)
      : ({ kind: 'apply_option', optionId } as const)
  void run(
    `damage:${p.entry.id}`,
    { kind: 'damage.resolve', damageEntryId: p.entry.id, resolution },
    `Damage on ${p.targetLabel} resolved`,
  )
}
function defer(prompt: Prompt) {
  void run(`prompt:${prompt.id}`, { kind: 'prompt.defer', promptId: prompt.id }, 'Deferred')
}

// ---- Manual override (pending) ----------------------------------------------------------------
const manualFor = ref<PendingView | null>(null)
const manualCart = ref<InstanceType<typeof DamageCart> | null>(null)
async function submitManual() {
  const p = manualFor.value
  const comps = manualCart.value?.read()
  if (!p || !comps) return
  const ok = await run(
    `damage:${p.entry.id}`,
    {
      kind: 'damage.resolve',
      damageEntryId: p.entry.id,
      resolution: {
        kind: 'manual_override',
        components: comps.map((c) => ({ type: c.type, effective: c.amount })),
      },
    },
    `Manual damage on ${p.targetLabel}`,
  )
  if (ok) manualFor.value = null
}
const manualOpen = computed({
  get: () => manualFor.value !== null,
  set: (v) => {
    if (!v) manualFor.value = null
  },
})

// ---- DM report (ally damage / manual correction) --------------------------------------------
const targetId = ref<string>('')
const allyId = ref<string>('')
const reportCart = ref<InstanceType<typeof DamageCart> | null>(null)
const targets = computed(() => state.value.creatures.filter((c) => c.defeat !== 'confirmed'))
const allies = computed(() =>
  state.value.creatures.filter((c) => c.allegiance === 'ally' && c.defeat !== 'confirmed'),
)
watch(
  () => store.damageTargetId,
  (id) => {
    if (id) targetId.value = id
  },
  { immediate: true },
)
async function submitReport() {
  const target = state.value.creatures.find((c) => c.id === targetId.value)
  const comps = reportCart.value?.read()
  if (!target || !comps) return
  const ok = await run(
    'damage:report',
    {
      kind: 'damage.submit',
      targetPublicId: target.publicId,
      components: comps,
      ...(allyId.value ? { onBehalfOfAllyId: allyId.value } : {}),
    },
    `Damage reported on ${target.dmLabel}`,
  )
  if (ok) reportCart.value?.reset()
}

// ---- Corrections ----------------------------------------------------------------------------
const correcting = ref<DamageEntry | null>(null)
const correctCart = ref<InstanceType<typeof DamageCart> | null>(null)
const correctReason = ref('')
const correctInitial = computed<CartRow[]>(
  () => correcting.value?.original.map((c) => ({ type: c.type, amount: String(c.amount) })) ?? [],
)
const correctOpen = computed({
  get: () => correcting.value !== null,
  set: (v) => {
    if (!v) correcting.value = null
  },
})
async function submitCorrection() {
  const e = correcting.value
  const comps = correctCart.value?.read()
  if (!e || !comps) return
  const ok = await run(
    `damage:${e.id}`,
    {
      kind: 'damage.correct',
      damageEntryId: e.id,
      components: comps,
      ...(correctReason.value.trim() ? { reason: correctReason.value.trim() } : {}),
    },
    `Entry #${e.seq} corrected`,
  )
  if (ok) {
    correcting.value = null
    correctReason.value = ''
  }
}

const voiding = ref<{ id: string; seq: number } | null>(null)
const voidOpen = computed({
  get: () => voiding.value !== null,
  set: (v) => {
    if (!v) voiding.value = null
  },
})
async function submitVoid() {
  const v = voiding.value
  if (!v) return
  const ok = await run(
    `damage:${v.id}`,
    { kind: 'damage.void', damageEntryId: v.id },
    `Entry #${v.seq} voided`,
  )
  if (ok) voiding.value = null
}
</script>

<template>
  <div class="grid content-start gap-5">
    <section aria-labelledby="pending-title" class="grid gap-2">
      <h2 id="pending-title" class="text-xl">
        Needs a decision
        <span class="tabular text-base text-muted">({{ pending.length + reviews.length }})</span>
      </h2>
      <p v-if="!pending.length && !reviews.length" class="text-muted">
        Nothing pending. Ordinary damage applies automatically.
      </p>
      <article
        v-for="p in pending"
        :key="p.entry.id"
        class="grid gap-2 rounded-panel border border-attention bg-surface p-3"
        data-testid="pending-damage"
      >
        <header class="flex flex-wrap items-center gap-2">
          <StatusBadge
            :status="p.prompt?.status === 'deferred' ? 'pending' : 'attention'"
            :label="p.prompt?.status === 'deferred' ? 'Deferred' : 'Pending'"
          />
          <h3 class="font-sans text-lg font-semibold">
            <span class="tabular">{{ p.originalText }}</span> → {{ p.targetLabel }}
          </h3>
          <span class="text-sm text-muted">
            from {{ p.sourceLabel }} · R{{ p.entry.round }} · {{ formatClock(p.entry.at) }}
          </span>
        </header>
        <p class="text-sm text-attention">{{ p.reasonText }}</p>
        <ul v-if="p.prompt" class="grid gap-1.5">
          <li v-for="o in p.prompt.options" :key="o.id" class="grid gap-0.5">
            <BaseButton
              :variant="o.id === 'normal' ? 'primary' : 'secondary'"
              class="w-fit"
              :disabled="!writable || isBusy(`damage:${p.entry.id}`)"
              :disabled-reason="disabledReason"
              @click="resolve(p, o.id)"
            >
              {{ o.label }}
            </BaseButton>
            <p v-if="conditionalText(p, o.id)" class="text-sm text-muted">
              {{ conditionalText(p, o.id) }}
            </p>
          </li>
        </ul>
        <BaseButton
          v-else
          variant="primary"
          class="w-fit"
          :disabled="!writable"
          @click="resolve(p, 'normal')"
        >
          Apply damage normally
        </BaseButton>
        <div class="flex flex-wrap gap-2">
          <BaseButton variant="ghost" :disabled="!writable" @click="manualFor = p">
            <PencilLine class="size-4" aria-hidden="true" />Custom amount…
          </BaseButton>
          <BaseButton
            v-if="p.prompt && p.prompt.status === 'open'"
            variant="ghost"
            :disabled="!writable"
            @click="defer(p.prompt)"
          >
            <Hourglass class="size-4" aria-hidden="true" />Defer
          </BaseButton>
        </div>
      </article>
      <article
        v-for="r in reviews"
        :key="r.id"
        class="grid gap-2 rounded-panel border border-attention bg-surface p-3"
      >
        <h3 class="font-sans font-semibold">Review a correction</h3>
        <p>{{ r.reason }}</p>
        <BaseButton
          class="w-fit"
          :disabled="!writable"
          @click="
            run(
              `prompt:${r.id}`,
              { kind: 'prompt.resolve', promptId: r.id, resolution: { outcome: 'reviewed' } },
              'Correction reviewed',
            )
          "
        >
          Mark reviewed
        </BaseButton>
      </article>
    </section>

    <section aria-labelledby="report-title" class="grid gap-2">
      <h2 id="report-title" class="text-xl">Report damage</h2>
      <form
        class="grid gap-3 rounded-panel border border-line bg-surface p-3"
        @submit.prevent="submitReport"
      >
        <div class="flex flex-wrap gap-3">
          <label class="grid gap-1 text-sm">
            Target
            <select
              v-model="targetId"
              class="min-h-touch min-w-56 rounded-control border border-line bg-canvas px-2"
              required
            >
              <option value="" disabled>Choose a creature</option>
              <option v-for="c in targets" :key="c.id" :value="c.id">
                {{ c.dmLabel }}{{ c.visibility === 'hidden' ? ' (hidden)' : '' }}
              </option>
            </select>
          </label>
          <label class="grid gap-1 text-sm">
            Dealt by
            <select
              v-model="allyId"
              class="min-h-touch min-w-48 rounded-control border border-line bg-canvas px-2"
            >
              <option value="">DM (manual)</option>
              <option v-for="a in allies" :key="a.id" :value="a.id">{{ a.dmLabel }} (ally)</option>
            </select>
          </label>
        </div>
        <DamageCart ref="reportCart" />
        <BaseButton
          type="submit"
          variant="primary"
          class="w-fit"
          :loading="isBusy('damage:report')"
          :disabled="!writable || !targetId"
          :disabled-reason="disabledReason"
        >
          Log hit
        </BaseButton>
      </form>
    </section>

    <section aria-labelledby="history-title" class="grid gap-2">
      <h2 id="history-title" class="text-xl">History</h2>
      <p v-if="!history.length" class="text-muted">No damage recorded yet.</p>
      <ol class="grid gap-1.5">
        <li
          v-for="row in history"
          :key="row.entry.id"
          class="grid gap-1 rounded-panel border border-line bg-surface px-3 py-2"
          :class="row.voided ? 'opacity-60' : ''"
          data-testid="ledger-row"
        >
          <div class="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
            <span class="tabular text-sm text-muted">#{{ row.entry.seq }}</span>
            <span class="font-medium" :class="row.voided ? 'line-through' : ''">
              {{ row.title }}
              <template v-if="row.targetLabel"> → {{ row.targetLabel }}</template>
            </span>
            <span class="text-sm text-muted">
              {{ row.sourceLabel }} · R{{ row.entry.round }} · {{ formatClock(row.entry.at) }}
            </span>
            <span class="ml-auto text-sm" :class="row.voided ? 'text-muted' : 'text-ink'">
              {{ row.statusLabel }}
            </span>
          </div>
          <p v-if="row.originalText || row.effectiveText" class="tabular text-sm">
            <template v-if="row.originalText">{{ row.originalText }}</template>
            <template v-if="row.effectiveText"> · {{ row.effectiveText }}</template>
            <template v-if="row.modifiers.length">
              <span class="text-highlight"> · {{ row.modifiers.join(', ') }}</span>
            </template>
          </p>
          <p v-if="row.appliedText" class="tabular text-sm text-muted">{{ row.appliedText }}</p>
          <p v-if="row.reviewReason" class="text-sm text-attention">
            Review: {{ row.reviewReason }}
          </p>
          <div v-if="!row.voided && row.entry.kind !== 'void'" class="flex gap-1">
            <button
              v-if="row.correctable && row.entry.kind === 'damage'"
              type="button"
              class="inline-flex min-h-8 items-center gap-1 rounded-control px-2 text-sm text-muted hover:bg-raised hover:text-ink disabled:opacity-40"
              :disabled="!writable"
              @click="correcting = row.entry as DamageEntry"
            >
              <PencilLine class="size-4" aria-hidden="true" />Correct
            </button>
            <button
              v-if="row.entry.status !== 'pending'"
              type="button"
              class="inline-flex min-h-8 items-center gap-1 rounded-control px-2 text-sm text-muted hover:bg-raised hover:text-ink disabled:opacity-40"
              :disabled="!writable"
              @click="voiding = { id: row.entry.id, seq: row.entry.seq }"
            >
              <Undo2 class="size-4" aria-hidden="true" />Void
            </button>
          </div>
        </li>
      </ol>
    </section>

    <BaseDialog
      v-model:open="manualOpen"
      title="Custom damage"
      description="Enter the effective damage to apply for each type."
    >
      <DamageCart
        v-if="manualFor"
        ref="manualCart"
        :initial="manualFor.entry.original.map((c) => ({ type: c.type, amount: String(c.amount) }))"
        amount-label="Effective"
        allow-zero
      />
      <template #actions>
        <BaseButton @click="manualFor = null">Cancel</BaseButton>
        <BaseButton variant="primary" :disabled="!writable" @click="submitManual">
          Apply
        </BaseButton>
      </template>
    </BaseDialog>

    <BaseDialog
      v-model:open="correctOpen"
      title="Correct damage entry"
      description="Replays HP from this entry. Earlier decisions that depended on it are flagged for review, not re-run."
    >
      <div v-if="correcting" class="grid gap-3">
        <DamageCart ref="correctCart" :initial="correctInitial" />
        <label class="grid gap-1 text-sm">
          Reason (optional)
          <input
            v-model="correctReason"
            maxlength="120"
            class="min-h-touch rounded-control border border-line bg-canvas px-3"
          />
        </label>
      </div>
      <template #actions>
        <BaseButton @click="correcting = null">Cancel</BaseButton>
        <BaseButton variant="primary" :disabled="!writable" @click="submitCorrection">
          Save correction
        </BaseButton>
      </template>
    </BaseDialog>

    <BaseDialog
      v-model:open="voidOpen"
      title="Void this entry?"
      description="HP is replayed without it. Dependent decisions are flagged for review."
    >
      <template #actions>
        <BaseButton @click="voiding = null">Keep entry</BaseButton>
        <BaseButton variant="danger" :disabled="!writable" @click="submitVoid">
          <Undo2 class="size-4" aria-hidden="true" />Void entry
        </BaseButton>
      </template>
    </BaseDialog>
  </div>
</template>
