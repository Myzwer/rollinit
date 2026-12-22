<script setup lang="ts">
import { Lock } from '@lucide/vue'
import { computed, ref, watch } from 'vue'
import { useConnectionStore } from '@/lib/stores/connection'
import { COLLAB_TEXT_MAX } from '@/schemas/collab'
import { DAMAGE_TYPES, type DamageType } from '@/schemas/common'
import type { PlayerSnapshot } from '@/schemas/contracts'
import { sendPlayerCommand } from '../composables/usePlayerCommand'
import {
  TRI_STATE_LABELS,
  TYPE_GUESS_LABELS,
  draftFromIntel,
  textPatch,
  triStatePatch,
  typeGuessPatch,
  type IntelPatch,
  type IntelTextField,
  type TriState,
  type TypeGuess,
} from '../model/intel'
import { formatTime, participantName, type CreatureView } from '../model/view'

/**
 * Shared player guesses. Clearly labelled as guesses; never verified, reset or corrected by the
 * engine. Edits carry the revision they were based on; a concurrent edit is reported instead of
 * silently overwritten, and the player's typed value is kept so they can re-apply it.
 */
const props = defineProps<{ snapshot: PlayerSnapshot; creature: CreatureView; unlocked: boolean }>()

const connection = useConnectionStore()
const intel = computed(() =>
  props.snapshot.collab.intel.find((i) => i.creaturePublicId === props.creature.publicId),
)
const draft = ref(draftFromIntel(intel.value))
const guessCount = computed(() => Object.keys(draft.value.damageTypeGuesses).length)
const focused = ref<IntelTextField | null>(null)
const saving = ref(false)
const message = ref<string | null>(null)
const retryPatch = ref<IntelPatch | null>(null)

watch(
  () => [props.creature.publicId, intel.value?.rev] as const,
  ([id], prev) => {
    const fresh = draftFromIntel(intel.value)
    if (prev && prev[0] === id && focused.value) fresh[focused.value] = draft.value[focused.value]
    draft.value = fresh
    if (!prev || prev[0] !== id) {
      message.value = null
      retryPatch.value = null
    }
  },
)

async function apply(patch: IntelPatch | null) {
  if (!patch || !props.unlocked) return
  saving.value = true
  message.value = null
  const res = await sendPlayerCommand(props.snapshot.encounterId, {
    kind: 'intel.update',
    creaturePublicId: props.creature.publicId,
    expectedRev: intel.value?.rev ?? 0,
    patch,
  })
  saving.value = false
  if (res.ok) {
    retryPatch.value = null
    return
  }
  message.value = res.message
  retryPatch.value = res.error.code === 'stale_revision' ? patch : null
}

function saveText(field: IntelTextField) {
  focused.value = null
  void apply(textPatch(intel.value, field, draft.value[field]))
}

function setTri(field: 'believedBloodied' | 'believedReactionUsed', value: TriState) {
  draft.value[field] = value
  void apply(triStatePatch(intel.value, field, value))
}

function setGuess(type: DamageType, guess: TypeGuess) {
  draft.value.damageTypeGuesses[type] = guess
  void apply(typeGuessPatch(intel.value, type, guess))
}

const disabled = computed(() => !props.unlocked || !connection.writesAllowed)
const TRI: TriState[] = ['unknown', 'yes', 'no']
const GUESSES: TypeGuess[] = ['unknown', 'normal', 'resistant', 'immune', 'vulnerable']
const TEXT: { field: Exclude<IntelTextField, 'observedTraits'>; label: string; hint: string }[] = [
  { field: 'suspectedAc', label: 'Suspected AC', hint: 'e.g. 15–17' },
  { field: 'suspectedRange', label: 'Suspected range', hint: 'e.g. 60 ft' },
  { field: 'guessedHp', label: 'Guessed HP', hint: 'e.g. about 40' },
]
</script>

<template>
  <section aria-labelledby="intel-heading" class="grid gap-3">
    <header class="grid gap-0.5">
      <h3 id="intel-heading" class="text-lg">Party guesses</h3>
      <p class="text-sm text-muted">
        Shared by the players. Not confirmed by the DM and may be wrong.
      </p>
    </header>

    <p
      v-if="!unlocked"
      class="flex items-center gap-2 rounded-control bg-raised px-3 py-2 text-sm text-muted"
    >
      <Lock class="size-4" aria-hidden="true" />
      Shared guesses, names and journals unlock in round 2.
    </p>

    <template v-else>
      <div class="grid grid-cols-[repeat(auto-fit,minmax(9rem,1fr))] gap-3">
        <label v-for="t in TEXT" :key="t.field" class="grid min-w-0 gap-1">
          <span class="text-sm font-medium">{{ t.label }}</span>
          <input
            v-model="draft[t.field]"
            :placeholder="t.hint"
            maxlength="120"
            autocomplete="off"
            :disabled="disabled"
            class="min-h-touch w-full min-w-0 rounded-control border border-line bg-canvas px-3 text-ink placeholder:text-muted disabled:opacity-50"
            @focus="focused = t.field"
            @blur="saveText(t.field)"
            @keydown.enter.prevent="($event.target as HTMLInputElement).blur()"
          />
        </label>
      </div>

      <div class="grid grid-cols-[repeat(auto-fit,minmax(14rem,1fr))] gap-3">
        <fieldset
          v-for="f in [
            { field: 'believedBloodied', label: 'Looks bloodied?' },
            { field: 'believedReactionUsed', label: 'Reaction used this round?' },
          ] as const"
          :key="f.field"
          class="grid gap-1"
          :disabled="disabled"
        >
          <legend class="mb-1 text-sm font-medium">{{ f.label }}</legend>
          <div class="flex gap-1">
            <button
              v-for="v in TRI"
              :key="v"
              type="button"
              class="min-h-touch flex-1 rounded-control border px-2 text-sm disabled:opacity-50"
              :class="
                draft[f.field] === v
                  ? 'border-highlight bg-raised text-ink'
                  : 'border-line bg-canvas text-muted'
              "
              :aria-pressed="draft[f.field] === v"
              @click="setTri(f.field, v)"
            >
              {{ TRI_STATE_LABELS[v] }}
            </button>
          </div>
        </fieldset>
      </div>

      <details class="rounded-control border border-line bg-canvas p-3">
        <summary class="cursor-pointer text-sm font-medium">
          Damage type guesses
          <span class="font-normal text-muted"
            >({{ guessCount ? `${guessCount} guessed` : 'none yet' }})</span
          >
        </summary>
        <div class="mt-2 grid grid-cols-[repeat(auto-fill,minmax(13rem,1fr))] gap-x-4 gap-y-2">
          <label
            v-for="type in DAMAGE_TYPES"
            :key="type"
            class="flex min-w-0 items-center justify-between gap-2"
          >
            <span class="min-w-0 truncate capitalize">{{ type }}</span>
            <select
              :value="draft.damageTypeGuesses[type] ?? 'unknown'"
              :disabled="disabled"
              class="min-h-touch w-32 shrink-0 rounded-control border bg-surface px-2 text-sm"
              :class="
                (draft.damageTypeGuesses[type] ?? 'unknown') === 'unknown'
                  ? 'border-line text-muted'
                  : 'border-highlight text-ink'
              "
              @change="setGuess(type, ($event.target as HTMLSelectElement).value as TypeGuess)"
            >
              <option v-for="g in GUESSES" :key="g" :value="g">{{ TYPE_GUESS_LABELS[g] }}</option>
            </select>
          </label>
        </div>
      </details>

      <label class="grid gap-1">
        <span class="text-sm font-medium">Observed abilities and traits</span>
        <textarea
          v-model="draft.observedTraits"
          rows="3"
          :maxlength="COLLAB_TEXT_MAX"
          :disabled="disabled"
          class="w-full resize-y rounded-control border border-line bg-canvas p-3 text-ink disabled:opacity-50"
          @focus="focused = 'observedTraits'"
          @blur="saveText('observedTraits')"
        />
      </label>

      <p class="text-sm text-muted" aria-live="polite">
        <template v-if="saving">Saving…</template>
        <template v-else-if="intel">
          Last edited by {{ participantName(snapshot.public, intel.updatedByParticipantId) }} ·
          {{ formatTime(intel.updatedAt) }}
        </template>
        <template v-else>No guesses yet.</template>
      </p>
      <div
        v-if="message"
        role="alert"
        class="flex flex-wrap items-center gap-2 text-sm text-attention"
      >
        {{ message }}
        <button
          v-if="retryPatch"
          type="button"
          class="min-h-touch rounded-control border border-attention px-3"
          @click="apply(retryPatch)"
        >
          Apply my change again
        </button>
      </div>
    </template>
  </section>
</template>
