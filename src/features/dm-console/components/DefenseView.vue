<script setup lang="ts">
import { computed } from 'vue'
import type { CreatureDefinitionV1 } from '@/schemas/creature'
import type { CreatureInstance, LiveStateV1 } from '@/schemas/live-state'
import {
  defenseAbilities,
  describeTypeSet,
  formatMod,
  offTurnOptions,
  saveViews,
  titleCase,
} from '../model/abilities'
import AbilityList from './AbilityList.vue'

/** Defense: AC, saves and damage defenses first, then reactions and off-turn options. */
const props = defineProps<{
  state: LiveStateV1
  def: CreatureDefinitionV1
  creature: CreatureInstance
  disabledReason: string | undefined
}>()

const saves = computed(() => saveViews(props.def))
const defenses = computed(() => [
  { label: 'Resistances', ...describeTypeSet(props.def.defenses.resistances) },
  { label: 'Immunities', ...describeTypeSet(props.def.defenses.immunities) },
  { label: 'Vulnerabilities', ...describeTypeSet(props.def.defenses.vulnerabilities) },
])
const defensive = computed(() => defenseAbilities(props.def))
const offTurn = computed(() =>
  offTurnOptions(props.def).filter((a) => !defensive.value.includes(a)),
)
</script>

<template>
  <div class="grid gap-4">
    <section class="grid gap-3 md:grid-cols-[auto_minmax(0,1fr)]" aria-label="Defenses">
      <div class="grid content-start gap-1 rounded-panel border border-line bg-surface p-3">
        <p class="text-sm text-muted">Armor Class</p>
        <p class="tabular text-4xl font-semibold">{{ def.ac.value }}</p>
        <p v-if="def.ac.note" class="text-sm text-muted">{{ def.ac.note }}</p>
      </div>
      <div class="grid gap-3">
        <div>
          <h3 class="mb-1 font-sans text-sm font-semibold text-muted">Saving throws</h3>
          <ul class="grid grid-cols-3 gap-1 sm:grid-cols-6">
            <li
              v-for="s in saves"
              :key="s.key"
              class="grid rounded-control border border-line bg-surface px-2 py-1 text-center"
              :title="s.derived ? 'Not listed: ability modifier shown' : 'Listed save bonus'"
            >
              <span class="text-xs text-muted">{{ s.label }}</span>
              <span class="tabular text-lg font-semibold" :class="s.derived ? 'text-muted' : ''">
                {{ formatMod(s.value) }}
              </span>
              <span v-if="!s.derived" class="text-xs text-highlight">listed</span>
            </li>
          </ul>
        </div>
        <dl class="grid grid-cols-[max-content_minmax(0,1fr)] gap-x-3 gap-y-1">
          <template v-for="d in defenses" :key="d.label">
            <dt class="text-muted">{{ d.label }}</dt>
            <dd :class="d.unknown ? 'text-attention' : ''">{{ d.text }}</dd>
          </template>
          <template v-for="r in def.defenses.flatReductions ?? []" :key="r.id">
            <dt class="text-muted">Reduces damage</dt>
            <dd :title="r.text">
              {{ r.amount }} · {{ r.damageTypes?.map(titleCase).join(', ') ?? 'all types' }}
              <span class="text-sm text-muted">(applied automatically)</span>
            </dd>
          </template>
          <template v-if="def.defenses.conditionImmunities?.length">
            <dt class="text-muted">Condition immunities</dt>
            <dd>{{ def.defenses.conditionImmunities.join(', ') }}</dd>
          </template>
        </dl>
      </div>
    </section>

    <section
      v-if="def.defenses.conditional?.length"
      class="grid gap-2"
      aria-labelledby="def-conditional"
    >
      <h3 id="def-conditional" class="text-lg text-highlight">Conditional defenses</h3>
      <ul class="grid gap-2">
        <li
          v-for="c in def.defenses.conditional"
          :key="c.id"
          class="rounded-panel border border-attention bg-surface p-3"
        >
          <p class="text-sm font-semibold text-attention">
            {{ titleCase(c.effect)
            }}<template v-if="c.damageTypes"> · {{ c.damageTypes.join(', ') }}</template>
            · DM decides
          </p>
          <p class="text-[0.95rem]">{{ c.text }}</p>
        </li>
      </ul>
    </section>

    <section v-if="defensive.length" class="grid gap-2" aria-labelledby="def-reactions">
      <h3 id="def-reactions" class="text-lg text-highlight">Reactions and defensive traits</h3>
      <AbilityList
        :state="state"
        :def="def"
        :creature="creature"
        :abilities="defensive"
        :disabled-reason="disabledReason"
      />
    </section>

    <section v-if="offTurn.length" class="grid gap-2" aria-labelledby="def-offturn">
      <h3 id="def-offturn" class="text-lg text-highlight">Legendary and villain options</h3>
      <AbilityList
        :state="state"
        :def="def"
        :creature="creature"
        :abilities="offTurn"
        :disabled-reason="disabledReason"
      />
    </section>
  </div>
</template>
