<script setup lang="ts">
import type { Ability, CreatureDefinitionV1 } from '@/schemas/creature'
import type { CreatureInstance, LiveStateV1 } from '@/schemas/live-state'
import { abilityAvailability, abilityUsage } from '../model/abilities'
import { useCreatureActions } from '../composables/useCreatureActions'
import AbilityCard from './AbilityCard.vue'

withDefaults(
  defineProps<{
    state: LiveStateV1
    def: CreatureDefinitionV1
    creature: CreatureInstance
    abilities: Ability[]
    disabledReason: string | undefined
    expanded?: boolean
  }>(),
  { expanded: false },
)
const actions = useCreatureActions()
</script>

<template>
  <div class="grid gap-2">
    <AbilityCard
      v-for="a in abilities"
      :key="a.id"
      :ability="a"
      :availability="abilityAvailability(state, def, creature, a)"
      :usage="abilityUsage(state, creature, a.id)"
      :expanded="expanded"
      :disabled-reason="disabledReason"
      :busy="actions.busy(creature, `use:${a.id}`)"
      @mark-used="actions.markUsed(creature, a)"
      @undo-use="actions.undoUse(creature, a)"
      @concentrate="actions.concentrate(creature, a)"
    />
  </div>
</template>
