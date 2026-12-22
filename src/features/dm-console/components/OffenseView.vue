<script setup lang="ts">
import { computed } from 'vue'
import type { CreatureDefinitionV1 } from '@/schemas/creature'
import type { CreatureInstance, LiveStateV1 } from '@/schemas/live-state'
import { offenseGroups, untaggedOffense } from '../model/abilities'
import AbilityList from './AbilityList.vue'

/** Offense: tactical groups ("Clustered enemies", "Single target"...) of promoted abilities. */
const props = defineProps<{
  state: LiveStateV1
  def: CreatureDefinitionV1
  creature: CreatureInstance
  disabledReason: string | undefined
}>()
const groups = computed(() => offenseGroups(props.def))
const other = computed(() => untaggedOffense(props.def))
</script>

<template>
  <div class="grid gap-4">
    <p v-if="def.summary" class="text-muted">{{ def.summary }}</p>
    <section
      v-for="g in groups"
      :key="g.group"
      class="grid gap-2"
      :aria-labelledby="`grp-${g.group}`"
    >
      <h3 :id="`grp-${g.group}`" class="text-lg text-highlight">{{ g.label }}</h3>
      <AbilityList
        :state="state"
        :def="def"
        :creature="creature"
        :abilities="g.abilities"
        :disabled-reason="disabledReason"
      />
    </section>
    <section v-if="other.length" class="grid gap-2" aria-labelledby="grp-other">
      <h3 id="grp-other" class="text-lg text-highlight">Other options</h3>
      <AbilityList
        :state="state"
        :def="def"
        :creature="creature"
        :abilities="other"
        :disabled-reason="disabledReason"
      />
    </section>
    <p v-if="!groups.length && !other.length" class="text-muted">
      No offensive options are promoted for this creature. Use the Full view.
    </p>
  </div>
</template>
