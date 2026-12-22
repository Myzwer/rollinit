<script setup lang="ts">
import { EyeOff, Heart, RotateCcw, Skull, Swords, Users } from '@lucide/vue'
import { computed, ref } from 'vue'
import BaseButton from '@/lib/ui/BaseButton.vue'
import StatusBadge from '@/lib/ui/StatusBadge.vue'
import type { CreatureDefinitionV1 } from '@/schemas/creature'
import type { CreatureInstance, LiveStateV1 } from '@/schemas/live-state'
import { healthOf } from '../model/health'
import { useCreatureActions } from '../composables/useCreatureActions'
import { useDmConsoleStore } from '../store'
import HpBar from './HpBar.vue'

/** Essentials for the inspected creature plus the quick HP / defeat controls. */
const props = defineProps<{
  state: LiveStateV1
  def: CreatureDefinitionV1
  creature: CreatureInstance
  nickname: string | null
  disabledReason: string | undefined
  intelAvailable: boolean
}>()
const emit = defineEmits<{ intel: [] }>()

const store = useDmConsoleStore()
const actions = useCreatureActions()
const health = computed(() => healthOf(props.creature))
const isActive = computed(
  () => props.state.turn?.slotId === props.creature.slotId && props.state.status !== 'lobby',
)
const healOpen = ref(false)
const healAmount = ref('')
const healError = ref<string | null>(null)

async function submitHeal() {
  const n = Number(healAmount.value)
  if (!Number.isInteger(n) || n < 1 || n > 100000) {
    healError.value = 'Enter a whole number from 1.'
    return
  }
  healError.value = null
  if (await actions.heal(props.creature, n)) {
    healAmount.value = ''
    healOpen.value = false
  }
}
</script>

<template>
  <header class="grid gap-2 rounded-panel border border-line bg-surface p-3">
    <div class="flex flex-wrap items-start gap-x-3 gap-y-1">
      <div class="grid min-w-0 flex-1 gap-0.5">
        <h2 class="truncate text-2xl" data-testid="inspected-name">{{ creature.dmLabel }}</h2>
        <p class="text-sm text-muted">
          Players see “{{ creature.publicLabel }}”<template v-if="nickname">
            · nickname “{{ nickname }}”
          </template>
          · {{ def.name }} · {{ creature.allegiance === 'ally' ? 'Ally' : 'Enemy' }}
        </p>
      </div>
      <div class="flex flex-wrap items-center gap-1.5">
        <StatusBadge v-if="isActive" status="current" />
        <span v-else class="rounded-control border border-line px-2 py-0.5 text-sm text-muted">
          Inspecting · not their turn
        </span>
        <StatusBadge v-if="creature.visibility === 'hidden'" status="hidden" />
        <StatusBadge v-if="creature.defeat === 'confirmed'" status="defeated" />
        <StatusBadge v-else-if="creature.defeat === 'flagged'" status="critical" label="0 HP" />
      </div>
    </div>

    <div class="flex flex-wrap items-center gap-x-5 gap-y-2">
      <p class="tabular grid">
        <span class="text-xs text-muted">AC</span>
        <span class="text-2xl font-semibold">{{ def.ac.value }}</span>
      </p>
      <div class="grid min-w-40 flex-1 sm:max-w-64">
        <span class="text-xs text-muted">HP</span>
        <HpBar :health="health" />
      </div>
      <p class="tabular grid text-sm">
        <span class="text-xs text-muted">Speed</span>
        <span>
          {{ def.speeds.walk ?? 0 }} ft.<template v-if="def.speeds.fly">
            · fly {{ def.speeds.fly }}</template
          >
        </span>
      </p>
      <div class="ml-auto flex flex-wrap gap-1.5">
        <BaseButton
          variant="ghost"
          :disabled="disabledReason !== undefined"
          :disabled-reason="disabledReason"
          :aria-expanded="healOpen"
          @click="healOpen = !healOpen"
        >
          <Heart class="size-4" aria-hidden="true" />Heal
        </BaseButton>
        <BaseButton variant="ghost" @click="store.reportDamageFor(creature.id)">
          <Swords class="size-4" aria-hidden="true" />Report damage
        </BaseButton>
        <BaseButton
          v-if="creature.defeat !== 'confirmed'"
          :variant="creature.defeat === 'flagged' ? 'primary' : 'ghost'"
          :disabled="disabledReason !== undefined"
          :disabled-reason="disabledReason"
          @click="store.defeatCreatureId = creature.id"
        >
          <Skull class="size-4" aria-hidden="true" />Confirm defeat
        </BaseButton>
        <BaseButton
          v-if="creature.defeat !== 'none'"
          variant="ghost"
          :disabled="disabledReason !== undefined || actions.busy(creature, 'defeat')"
          :disabled-reason="disabledReason"
          @click="actions.restore(creature)"
        >
          <RotateCcw class="size-4" aria-hidden="true" />Restore
        </BaseButton>
        <BaseButton
          variant="ghost"
          :disabled="!intelAvailable"
          disabled-reason="No shared player intel is loaded."
          @click="emit('intel')"
        >
          <Users class="size-4" aria-hidden="true" />Intel peek
        </BaseButton>
      </div>
    </div>

    <form
      v-if="healOpen"
      class="flex flex-wrap items-end gap-2 rounded-control bg-raised p-2"
      @submit.prevent="submitHeal"
    >
      <label class="grid gap-1 text-sm">
        Heal amount
        <input
          v-model="healAmount"
          inputmode="numeric"
          class="tabular min-h-touch w-28 rounded-control border border-line bg-canvas px-3"
          :aria-invalid="healError ? 'true' : undefined"
          autofocus
        />
      </label>
      <BaseButton type="submit" variant="primary" :loading="actions.busy(creature, 'hp')">
        Apply heal
      </BaseButton>
      <p class="text-xs text-muted">Healing is capped at max HP by the server.</p>
      <p v-if="healError" role="alert" class="w-full text-sm text-critical">{{ healError }}</p>
    </form>

    <p v-if="creature.visibility === 'hidden'" class="flex items-center gap-1.5 text-sm text-muted">
      <EyeOff class="size-4" aria-hidden="true" />Hidden from players. Reveal it from Overrides.
    </p>
  </header>
</template>
