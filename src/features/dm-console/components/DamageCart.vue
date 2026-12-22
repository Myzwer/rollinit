<script setup lang="ts">
import { Plus, X } from '@lucide/vue'
import { ref, useId } from 'vue'
import { DAMAGE_TYPES, type DamageType } from '@/schemas/common'
import { MAX_COMPONENT_AMOUNT, MAX_DAMAGE_COMPONENTS } from '@/schemas/damage'

/**
 * Typed components of ONE damage instance (e.g. 12 piercing + 15 radiant). Validation mirrors the
 * schema bounds so the DM sees errors inline; the server validates again.
 */
export interface CartRow {
  type: DamageType
  amount: string
}

const props = withDefaults(
  defineProps<{ initial?: CartRow[]; amountLabel?: string; allowZero?: boolean }>(),
  { initial: () => [{ type: 'slashing', amount: '' }], amountLabel: 'Amount', allowZero: false },
)
const rows = ref<CartRow[]>(props.initial.map((r) => ({ ...r })))
const error = ref<string | null>(null)
const uid = useId()

function add() {
  if (rows.value.length < MAX_DAMAGE_COMPONENTS) rows.value.push({ type: 'slashing', amount: '' })
}
function remove(i: number) {
  if (rows.value.length > 1) rows.value.splice(i, 1)
}

/** Parsed components, or null with an inline error. */
function read(): { type: DamageType; amount: number }[] | null {
  const min = props.allowZero ? 0 : 1
  const out: { type: DamageType; amount: number }[] = []
  for (const r of rows.value) {
    const n = Number(r.amount)
    if (r.amount.trim() === '' || !Number.isInteger(n) || n < min || n > MAX_COMPONENT_AMOUNT) {
      error.value = `Each amount must be a whole number from ${min} to ${MAX_COMPONENT_AMOUNT}.`
      return null
    }
    out.push({ type: r.type, amount: n })
  }
  error.value = null
  return out
}
function reset() {
  rows.value = [{ type: rows.value[0]?.type ?? 'slashing', amount: '' }]
  error.value = null
}
defineExpose({ read, reset })
</script>

<template>
  <fieldset class="grid gap-2">
    <legend class="mb-1 text-sm font-medium">Components of this hit</legend>
    <div v-for="(row, i) in rows" :key="i" class="flex flex-wrap items-end gap-2">
      <label class="grid gap-1 text-sm">
        <span>{{ amountLabel }}</span>
        <input
          :id="`${uid}-amt-${i}`"
          v-model="row.amount"
          inputmode="numeric"
          class="tabular min-h-touch w-24 rounded-control border border-line bg-canvas px-3 text-lg"
          :aria-invalid="error ? 'true' : undefined"
        />
      </label>
      <label class="grid gap-1 text-sm">
        <span>Type</span>
        <select
          v-model="row.type"
          class="min-h-touch rounded-control border border-line bg-canvas px-2 capitalize"
        >
          <option v-for="t in DAMAGE_TYPES" :key="t" :value="t">{{ t }}</option>
        </select>
      </label>
      <button
        v-if="rows.length > 1"
        type="button"
        class="inline-flex size-touch items-center justify-center rounded-control text-muted hover:bg-raised"
        :aria-label="`Remove component ${i + 1}`"
        @click="remove(i)"
      >
        <X class="size-4" aria-hidden="true" />
      </button>
    </div>
    <button
      v-if="rows.length < MAX_DAMAGE_COMPONENTS"
      type="button"
      class="inline-flex min-h-touch w-fit items-center gap-1 rounded-control px-2 text-sm text-muted hover:bg-raised hover:text-ink"
      @click="add"
    >
      <Plus class="size-4" aria-hidden="true" />Add damage type
    </button>
    <p v-if="error" role="alert" class="text-sm text-critical">{{ error }}</p>
  </fieldset>
</template>
