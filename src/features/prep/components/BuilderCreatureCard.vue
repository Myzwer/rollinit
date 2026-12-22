<script setup lang="ts">
import { EyeOff, Minus, Plus, RefreshCw, Trash2 } from '@lucide/vue'
import { computed, reactive, useId } from 'vue'
import BaseButton from '@/lib/ui/BaseButton.vue'
import BaseInput from '@/lib/ui/BaseInput.vue'
import type { Allegiance, Visibility } from '@/schemas/common'
import type { PreparedCreatureEntry } from '@/schemas/library'
import {
  MAX_QUANTITY,
  parseInitiative,
  type Grouping,
  type InstancePatch,
  type SnapshotStatus,
} from '../core/builder'

/** One selected library creature in the builder: quantity, grouping, side, visibility, pre-rolls. */
const props = defineProps<{ entry: PreparedCreatureEntry; status: SnapshotStatus }>()
const emit = defineEmits<{
  quantity: [n: number]
  grouping: [g: Grouping]
  entry: [
    patch: { allegiance?: Allegiance; visibility?: Visibility; sharedInitiative?: number | null },
  ]
  instance: [instanceId: string, patch: InstancePatch]
  refresh: []
  remove: []
}>()

const uid = useId()
const errors = reactive<Record<string, string | undefined>>({})
const count = computed(() => props.entry.instances.length)
const showInitiative = (v: number | null) => (v === null ? '' : String(v))

function onInitiative(key: string, raw: string, apply: (v: number | null) => void) {
  const r = parseInitiative(raw)
  if (r.ok) {
    errors[key] = undefined
    apply(r.value)
  } else {
    errors[key] = r.message
  }
}

function onHp(instanceId: string, raw: string) {
  const s = raw.trim()
  if (s === '') {
    errors[`hp-${instanceId}`] = undefined
    emit('instance', instanceId, { startingHp: null })
    return
  }
  const n = Number(s)
  if (!/^\d+$/.test(s) || n < 1 || n > 100000) {
    errors[`hp-${instanceId}`] = 'Whole number from 1.'
    return
  }
  errors[`hp-${instanceId}`] = undefined
  emit('instance', instanceId, { startingHp: n })
}

function onLabel(instanceId: string, key: 'publicLabel' | 'dmLabel', raw: string) {
  const v = raw.trim()
  const errKey = `${key}-${instanceId}`
  if (!v) {
    errors[errKey] = 'Required.'
    return
  }
  errors[errKey] = undefined
  emit('instance', instanceId, { [key]: v.slice(0, 120) })
}
</script>

<template>
  <article
    class="grid gap-3 rounded-panel border border-line bg-surface p-4"
    :aria-labelledby="`${uid}-title`"
    data-testid="builder-creature"
  >
    <header class="flex flex-wrap items-start justify-between gap-2">
      <div class="grid gap-0.5">
        <h3 :id="`${uid}-title`" class="font-sans text-base font-semibold">
          {{ entry.snapshot.name }}
        </h3>
        <p class="text-sm text-muted">
          AC {{ entry.snapshot.ac.value }} · HP {{ entry.snapshot.hp.average }}
          <template v-if="entry.snapshot.challengeRating">
            · CR {{ entry.snapshot.challengeRating }}
          </template>
        </p>
      </div>
      <BaseButton
        variant="ghost"
        :aria-label="`Remove ${entry.snapshot.name}`"
        @click="emit('remove')"
      >
        <Trash2 class="size-4" aria-hidden="true" />
      </BaseButton>
    </header>

    <p
      v-if="status !== 'current'"
      class="flex flex-wrap items-center gap-2 rounded-control bg-attention-bg px-3 py-2 text-sm"
    >
      <template v-if="status === 'library_changed'">
        The library version changed since this was added. This encounter keeps its copy.
        <BaseButton variant="secondary" @click="emit('refresh')">
          <RefreshCw class="size-4" aria-hidden="true" />Use latest library version
        </BaseButton>
      </template>
      <template v-else> Removed from the library. This encounter keeps its own copy. </template>
    </p>

    <div class="flex flex-wrap items-end gap-4">
      <div class="grid gap-1">
        <span :id="`${uid}-qty`" class="text-sm font-medium">Quantity</span>
        <div class="flex items-center gap-1" role="group" :aria-labelledby="`${uid}-qty`">
          <BaseButton
            variant="secondary"
            aria-label="Fewer"
            :disabled="count <= 1"
            @click="emit('quantity', count - 1)"
          >
            <Minus class="size-4" aria-hidden="true" />
          </BaseButton>
          <output class="tabular w-10 text-center text-lg" aria-live="polite">{{ count }}</output>
          <BaseButton
            variant="secondary"
            aria-label="More"
            :disabled="count >= MAX_QUANTITY"
            @click="emit('quantity', count + 1)"
          >
            <Plus class="size-4" aria-hidden="true" />
          </BaseButton>
        </div>
      </div>

      <fieldset class="grid gap-1">
        <legend class="text-sm font-medium">Side</legend>
        <div class="flex gap-3">
          <label
            v-for="a in ['enemy', 'ally'] as const"
            :key="a"
            class="inline-flex min-h-touch items-center gap-2"
          >
            <input
              type="radio"
              class="size-4 accent-primary"
              :name="`${uid}-side`"
              :checked="entry.allegiance === a"
              @change="emit('entry', { allegiance: a })"
            />
            {{ a === 'enemy' ? 'Enemy' : 'Ally (DM-controlled)' }}
          </label>
        </div>
      </fieldset>

      <label class="inline-flex min-h-touch items-center gap-2">
        <input
          type="checkbox"
          class="size-4 accent-primary"
          :checked="entry.visibility === 'hidden'"
          @change="
            emit('entry', {
              visibility: ($event.target as HTMLInputElement).checked ? 'hidden' : 'visible',
            })
          "
        />
        <EyeOff class="size-4" aria-hidden="true" />Start hidden
      </label>

      <label v-if="count > 1" class="inline-flex min-h-touch items-center gap-2">
        <input
          type="checkbox"
          class="size-4 accent-primary"
          :checked="entry.grouping === 'shared'"
          @change="
            emit('grouping', ($event.target as HTMLInputElement).checked ? 'shared' : 'individual')
          "
        />
        Shared initiative
      </label>
    </div>

    <div v-if="entry.grouping === 'shared'" class="max-w-48">
      <BaseInput
        :model-value="showInitiative(entry.sharedInitiative)"
        label="Group initiative"
        inputmode="numeric"
        hint="Optional pre-roll"
        :error="errors.shared"
        @update:model-value="
          onInitiative('shared', $event, (v) => emit('entry', { sharedInitiative: v }))
        "
      />
    </div>
    <fieldset v-else class="grid gap-2">
      <legend class="mb-1 text-sm font-medium">Initiative (optional pre-rolls)</legend>
      <div class="grid grid-cols-[repeat(auto-fill,minmax(12rem,1fr))] gap-3">
        <BaseInput
          v-for="inst in entry.instances"
          :key="inst.instanceId"
          class="min-w-0"
          :model-value="showInitiative(inst.initiative)"
          :label="inst.dmLabel"
          inputmode="numeric"
          :error="errors[`init-${inst.instanceId}`]"
          @update:model-value="
            onInitiative(`init-${inst.instanceId}`, $event, (v) =>
              emit('instance', inst.instanceId, { initiative: v }),
            )
          "
        />
      </div>
    </fieldset>

    <details class="rounded-control border border-line bg-canvas p-3">
      <summary class="cursor-pointer text-sm">Labels, starting HP and notes (optional)</summary>
      <div class="mt-3 grid gap-4">
        <div
          v-for="inst in entry.instances"
          :key="inst.instanceId"
          class="grid gap-3 sm:grid-cols-2"
          data-testid="builder-instance"
        >
          <BaseInput
            :model-value="inst.dmLabel"
            label="DM name"
            :error="errors[`dmLabel-${inst.instanceId}`]"
            @update:model-value="onLabel(inst.instanceId, 'dmLabel', $event)"
          />
          <BaseInput
            :model-value="inst.publicLabel"
            label="Player-facing label"
            hint="What players see. Keep it generic."
            :error="errors[`publicLabel-${inst.instanceId}`]"
            @update:model-value="onLabel(inst.instanceId, 'publicLabel', $event)"
          />
          <BaseInput
            :model-value="inst.startingHp ?? ''"
            label="Starting HP"
            inputmode="numeric"
            :hint="`Default ${entry.snapshot.hp.average}`"
            :error="errors[`hp-${inst.instanceId}`]"
            @update:model-value="onHp(inst.instanceId, $event)"
          />
          <BaseInput
            :model-value="inst.note ?? ''"
            label="Note"
            hint="Optional, for this creature only"
            @update:model-value="emit('instance', inst.instanceId, { note: $event.slice(0, 600) })"
          />
        </div>
      </div>
    </details>
  </article>
</template>
