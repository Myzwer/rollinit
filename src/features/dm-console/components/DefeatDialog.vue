<script setup lang="ts">
import { Skull } from '@lucide/vue'
import { computed, ref, watch } from 'vue'
import BaseButton from '@/lib/ui/BaseButton.vue'
import BaseDialog from '@/lib/ui/BaseDialog.vue'
import type { LiveStateV1 } from '@/schemas/live-state'
import { useCreatureActions } from '../composables/useCreatureActions'
import { useDmConsoleStore } from '../store'

/**
 * Explicit defeat confirmation (0 HP never removes a creature by itself). The optional
 * "Make Your Mark" credit is never required and need not be the final damage dealer.
 */
const props = defineProps<{ state: LiveStateV1; disabledReason: string | undefined }>()
const store = useDmConsoleStore()
const actions = useCreatureActions()
const mark = ref('')

const creature = computed(() => props.state.creatures.find((c) => c.id === store.defeatCreatureId))
const open = computed({
  get: () => creature.value !== undefined,
  set: (v) => {
    if (!v) store.defeatCreatureId = null
  },
})
watch(open, () => (mark.value = ''))

async function confirm() {
  const c = creature.value
  if (!c) return
  if (await actions.confirmDefeat(c, mark.value || undefined)) store.defeatCreatureId = null
}
</script>

<template>
  <BaseDialog
    v-if="creature"
    v-model:open="open"
    :title="`Confirm defeat: ${creature.dmLabel}`"
    description="Greys it out and skips it in initiative. You can restore it later."
  >
    <div class="grid gap-3">
      <p class="tabular text-sm text-muted">HP {{ creature.hp.current }}/{{ creature.hp.max }}</p>
      <label v-if="state.features.makeYourMark" class="grid gap-1 text-sm">
        Make Your Mark (optional)
        <select
          v-model="mark"
          class="min-h-touch rounded-control border border-line bg-canvas px-2"
          data-testid="mark-select"
        >
          <option value="">No award</option>
          <option v-for="p in state.participants" :key="p.id" :value="p.id">
            {{ p.displayName }}
          </option>
        </select>
      </label>
    </div>
    <template #actions>
      <BaseButton @click="open = false">Cancel</BaseButton>
      <BaseButton
        variant="primary"
        :loading="actions.busy(creature, 'defeat')"
        :disabled="disabledReason !== undefined"
        :disabled-reason="disabledReason"
        data-testid="confirm-defeat"
        @click="confirm"
      >
        <Skull class="size-4" aria-hidden="true" />Confirm defeat
      </BaseButton>
    </template>
  </BaseDialog>
</template>
