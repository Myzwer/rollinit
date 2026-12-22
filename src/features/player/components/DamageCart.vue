<script setup lang="ts">
import { Check, Hourglass, Plus, RotateCcw, Swords, Trash2, X } from '@lucide/vue'
import { computed, nextTick, ref, watch } from 'vue'
import { useConnectionStore } from '@/lib/stores/connection'
import BaseButton from '@/lib/ui/BaseButton.vue'
import type { DamageType } from '@/schemas/common'
import type { PlayerSnapshot } from '@/schemas/contracts'
import { MAX_DAMAGE_COMPONENTS } from '@/schemas/damage'
import { sendPlayerCommand } from '../composables/usePlayerCommand'
import {
  COMMON_TYPES,
  OTHER_TYPES,
  addComponent,
  describeComponents,
  draftTotal,
  emptyDraft,
  removeComponent,
  validateDraft,
  type ComponentError,
  type DamageDraft,
} from '../model/damage'
import { canRetry, playerMessage } from '../model/messages'
import { formatTime, type CreatureView } from '../model/view'
import { usePlayerUiStore, type LocalDamage } from '../stores/playerUi'

/**
 * One hit = one damage instance with one or more typed components. "Log hit & add another"
 * keeps the form ready for the next independent hit; hits are never merged. Feedback is neutral
 * (sending / pending / confirmed / not applied) and never explains modifiers.
 */
const props = defineProps<{ snapshot: PlayerSnapshot; creature: CreatureView }>()

const ui = usePlayerUiStore()
const connection = useConnectionStore()
const draft = ref<DamageDraft>(emptyDraft(ui.lastDamageType))
const errors = ref<ComponentError[]>([])
const amountInputs = ref<HTMLInputElement[]>([])

watch(
  () => props.creature.publicId,
  () => {
    draft.value = emptyDraft(ui.lastDamageType)
    errors.value = []
  },
)

const blockedReason = computed(() => {
  const status = props.snapshot.public.status
  if (status === 'paused') return 'Paused by the DM. Damage can be logged when play resumes.'
  if (status !== 'active') return 'Damage can be logged while combat is running.'
  if (props.creature.defeated || !props.creature.targetable)
    return 'This creature cannot take damage right now.'
  if (!connection.writesAllowed) return 'You are offline. Damage is paused until you reconnect.'
  return null
})

const total = computed(() => draftTotal(draft.value))
const errorFor = (key: number) => errors.value.find((e) => e.key === key)

function setType(key: number, type: DamageType) {
  draft.value = {
    components: draft.value.components.map((c) => (c.key === key ? { ...c, type } : c)),
  }
  errors.value = errors.value.filter((e) => e.key !== key || e.amount)
}

function setAmount(key: number, amount: string) {
  draft.value = {
    components: draft.value.components.map((c) => (c.key === key ? { ...c, amount } : c)),
  }
}

async function focusAmount(index = 0) {
  await nextTick()
  amountInputs.value[index]?.focus()
}

function addType() {
  draft.value = addComponent(draft.value)
  void focusAmount(draft.value.components.length - 1)
}

/** Hits logged in quick succession reach the server in the order they were typed. */
let chain: Promise<void> = Promise.resolve()

function log(again: boolean) {
  if (blockedReason.value) return
  const result = validateDraft(draft.value)
  if (!result.ok) {
    errors.value = result.errors
    return
  }
  errors.value = []
  const commandId = crypto.randomUUID()
  const components = result.components
  ui.lastDamageType = components[components.length - 1]?.type ?? ui.lastDamageType
  ui.recordDamage({
    commandId,
    encounterId: props.snapshot.encounterId,
    targetPublicId: props.creature.publicId,
    components,
  })
  const keepTypes = draft.value.components.map((c) => c.type)
  draft.value = again
    ? { components: keepTypes.map((t) => emptyDraft(t).components[0]!) }
    : emptyDraft(ui.lastDamageType)
  void focusAmount()
  const target = props.creature.publicId
  chain = chain.then(() => submit(commandId, target, components))
}

async function submit(commandId: string, target: string, components: LocalDamage['components']) {
  ui.updateDamage(commandId, 'sending')
  const res = await sendPlayerCommand(
    props.snapshot.encounterId,
    { kind: 'damage.submit', targetPublicId: target, components },
    commandId,
  )
  ui.updateDamage(commandId, res.ok ? 'sent' : 'failed', res.ok ? null : res.error)
}

function retry(entry: LocalDamage) {
  void submit(entry.commandId, entry.targetPublicId, entry.components)
}

type Shown = {
  id: string
  label: string
  status: 'sending' | 'sent' | 'pending' | 'confirmed' | 'rejected' | 'failed'
  at: string
  local?: LocalDamage
}

const recent = computed<Shown[]>(() => {
  const server = new Map(props.snapshot.seat.submissions.map((s) => [s.commandId, s]))
  const shown: Shown[] = []
  const seen = new Set<string>()
  for (const d of ui.damageLog) {
    if (d.encounterId !== props.snapshot.encounterId) continue
    if (d.targetPublicId !== props.creature.publicId) continue
    seen.add(d.commandId)
    const s = server.get(d.commandId)
    shown.push({
      id: d.commandId,
      label: describeComponents(d.components),
      status: s ? s.status : d.state,
      at: s ? formatTime(s.at) : formatTime(new Date(d.sentAt).toISOString()),
      local: d,
    })
  }
  for (const s of props.snapshot.seat.submissions) {
    if (seen.has(s.commandId) || s.targetPublicId !== props.creature.publicId) continue
    shown.push({ id: s.commandId, label: 'Hit', status: s.status, at: formatTime(s.at) })
  }
  return shown.slice(0, 8)
})

const STATUS_TEXT: Record<Shown['status'], string> = {
  sending: 'Sending…',
  sent: 'Sent',
  pending: 'Pending',
  confirmed: 'Confirmed',
  rejected: 'Not applied',
  failed: 'Not sent',
}

defineExpose({ focusAmount })
</script>

<template>
  <section
    aria-labelledby="damage-heading"
    class="grid gap-3 rounded-panel border border-line bg-surface p-4"
  >
    <header class="flex items-center gap-2">
      <Swords class="size-5 text-highlight" aria-hidden="true" />
      <h2 id="damage-heading" class="text-lg">
        Log damage <span class="sr-only">on {{ creature.name }}</span>
      </h2>
      <span class="ml-auto truncate text-sm text-muted">on {{ creature.name }}</span>
    </header>

    <p
      v-if="blockedReason"
      class="rounded-control bg-raised px-3 py-2 text-sm text-muted"
      role="status"
    >
      {{ blockedReason }}
    </p>

    <form class="grid gap-3" novalidate @submit.prevent="log(false)">
      <fieldset
        v-for="(component, index) in draft.components"
        :key="component.key"
        class="grid gap-2 rounded-control border border-line p-3"
        :disabled="!!blockedReason"
      >
        <legend class="px-1 text-sm text-muted">
          {{ draft.components.length > 1 ? `Damage type ${index + 1} of this hit` : 'This hit' }}
        </legend>
        <div class="flex items-end gap-2">
          <label class="grid flex-1 gap-1">
            <span class="text-sm font-medium">Amount</span>
            <input
              ref="amountInputs"
              :value="component.amount"
              type="text"
              inputmode="numeric"
              autocomplete="off"
              enterkeyhint="done"
              class="tabular min-h-touch w-full rounded-control border bg-canvas px-3 py-2 text-2xl text-ink"
              :class="errorFor(component.key)?.amount ? 'border-critical' : 'border-line'"
              :aria-invalid="errorFor(component.key)?.amount ? 'true' : undefined"
              @input="setAmount(component.key, ($event.target as HTMLInputElement).value)"
            />
          </label>
          <BaseButton
            v-if="draft.components.length > 1"
            variant="ghost"
            :aria-label="`Remove damage type ${index + 1}`"
            @click="draft = removeComponent(draft, component.key)"
          >
            <Trash2 class="size-5" aria-hidden="true" />
          </BaseButton>
        </div>
        <p v-if="errorFor(component.key)?.amount" class="text-sm text-critical" role="alert">
          {{ errorFor(component.key)?.amount }}
        </p>

        <div
          role="radiogroup"
          :aria-label="`Damage type ${index + 1}`"
          class="flex flex-wrap gap-1.5"
        >
          <button
            v-for="type in COMMON_TYPES"
            :key="type"
            type="button"
            role="radio"
            :aria-checked="component.type === type"
            class="min-h-touch rounded-control border px-3 text-sm capitalize"
            :class="
              component.type === type
                ? 'border-highlight bg-raised text-ink'
                : 'border-line bg-canvas text-muted hover:text-ink'
            "
            @click="setType(component.key, type)"
          >
            <Check v-if="component.type === type" class="mr-1 inline size-4" aria-hidden="true" />{{
              type
            }}
          </button>
          <label class="inline-flex items-center gap-1">
            <span class="sr-only">Other damage type</span>
            <select
              class="min-h-touch rounded-control border bg-canvas px-2 text-sm capitalize"
              :class="
                component.type && OTHER_TYPES.includes(component.type)
                  ? 'border-highlight text-ink'
                  : 'border-line text-muted'
              "
              :value="component.type && OTHER_TYPES.includes(component.type) ? component.type : ''"
              @change="
                setType(component.key, ($event.target as HTMLSelectElement).value as DamageType)
              "
            >
              <option value="" disabled>Other…</option>
              <option v-for="type in OTHER_TYPES" :key="type" :value="type">{{ type }}</option>
            </select>
          </label>
        </div>
        <p v-if="errorFor(component.key)?.type" class="text-sm text-critical" role="alert">
          {{ errorFor(component.key)?.type }}
        </p>
      </fieldset>

      <div class="flex flex-wrap items-center gap-2">
        <BaseButton
          variant="ghost"
          :disabled="!!blockedReason || draft.components.length >= MAX_DAMAGE_COMPONENTS"
          @click="addType"
        >
          <Plus class="size-5" aria-hidden="true" /> Add damage type to this hit
        </BaseButton>
        <p class="tabular ml-auto text-muted" aria-live="polite">
          Total <span class="text-lg text-ink">{{ total }}</span>
          <span class="text-sm"> · one hit</span>
        </p>
      </div>

      <div class="grid gap-2 sm:grid-cols-2">
        <BaseButton
          type="submit"
          variant="primary"
          :disabled="!!blockedReason"
          :disabled-reason="blockedReason ?? undefined"
        >
          Log hit
        </BaseButton>
        <BaseButton :disabled="!!blockedReason" @click="log(true)">
          Log hit &amp; add another
        </BaseButton>
      </div>
    </form>

    <section v-if="recent.length" aria-label="Your recent hits on this creature" class="grid gap-1">
      <h3 class="text-sm text-muted">Your recent hits here</h3>
      <ul class="grid gap-1" aria-live="polite">
        <li
          v-for="hit in recent"
          :key="hit.id"
          class="flex flex-wrap items-center gap-2 rounded-control bg-canvas px-3 py-1.5 text-sm"
        >
          <span class="tabular">{{ hit.label }}</span>
          <span class="text-muted">{{ hit.at }}</span>
          <span
            class="ml-auto inline-flex items-center gap-1"
            :class="{
              'text-success': hit.status === 'confirmed',
              'text-attention': hit.status === 'pending' || hit.status === 'sending',
              'text-muted': hit.status === 'sent' || hit.status === 'rejected',
              'text-critical': hit.status === 'failed',
            }"
          >
            <Check v-if="hit.status === 'confirmed'" class="size-4" aria-hidden="true" />
            <Hourglass
              v-else-if="hit.status === 'pending' || hit.status === 'sending'"
              class="size-4"
              aria-hidden="true"
            />
            <X
              v-else-if="hit.status === 'failed' || hit.status === 'rejected'"
              class="size-4"
              aria-hidden="true"
            />
            {{ STATUS_TEXT[hit.status] }}
          </span>
          <template v-if="hit.status === 'failed' && hit.local">
            <span class="basis-full text-critical">
              {{ hit.local.error ? playerMessage(hit.local.error) : '' }}
            </span>
            <BaseButton
              v-if="hit.local.error && canRetry(hit.local.error)"
              :disabled="!connection.writesAllowed"
              @click="retry(hit.local)"
            >
              <RotateCcw class="size-4" aria-hidden="true" /> Retry
            </BaseButton>
            <BaseButton variant="ghost" @click="ui.forgetDamage(hit.id)">Dismiss</BaseButton>
          </template>
        </li>
      </ul>
    </section>
  </section>
</template>
