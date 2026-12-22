<script setup lang="ts">
import { computed, ref } from 'vue'
import BaseTabs from '@/lib/ui/BaseTabs.vue'
import { ABILITY_KEYS } from '@/schemas/common'
import type { CreatureDefinitionV1 } from '@/schemas/creature'
import {
  ABILITY_LABELS,
  defenseAbilities,
  defenseSetText,
  offenseGroups,
  resourceText,
  saveBonus,
  signed,
  speedText,
  triggerText,
} from '../core/creature-view'
import AbilityCard from './AbilityCard.vue'

/** Read-only inspection of a creature definition: essentials, Offense / Defense / Full. */
const props = defineProps<{ creature: CreatureDefinitionV1 }>()
const tab = ref('offense')
const groups = computed(() => offenseGroups(props.creature))
const defense = computed(() => defenseAbilities(props.creature))
const c = computed(() => props.creature)
</script>

<template>
  <div class="grid gap-4">
    <dl class="grid grid-cols-2 gap-3 sm:grid-cols-4">
      <div class="rounded-control border border-line bg-canvas p-3">
        <dt class="text-sm text-muted">Armor class</dt>
        <dd class="tabular text-xl font-semibold">
          {{ c.ac.value }}
          <span v-if="c.ac.note" class="text-sm font-normal text-muted">{{ c.ac.note }}</span>
        </dd>
      </div>
      <div class="rounded-control border border-line bg-canvas p-3">
        <dt class="text-sm text-muted">Hit points</dt>
        <dd class="tabular text-xl font-semibold">
          {{ c.hp.average }}
          <span v-if="c.hp.formula" class="text-sm font-normal text-muted">{{ c.hp.formula }}</span>
        </dd>
      </div>
      <div class="rounded-control border border-line bg-canvas p-3">
        <dt class="text-sm text-muted">Speed</dt>
        <dd>{{ speedText(c) }}</dd>
      </div>
      <div class="rounded-control border border-line bg-canvas p-3">
        <dt class="text-sm text-muted">Initiative</dt>
        <dd class="tabular">
          {{ c.initiativeBonus !== undefined ? signed(c.initiativeBonus) : 'Not listed' }}
        </dd>
      </div>
    </dl>

    <table class="tabular w-full text-center text-sm">
      <caption class="sr-only">
        Ability scores and saving throws
      </caption>
      <thead>
        <tr class="text-muted">
          <th scope="col" class="text-left font-normal">Score</th>
          <th v-for="k in ABILITY_KEYS" :key="k" scope="col" class="font-normal">
            {{ ABILITY_LABELS[k] }}
          </th>
        </tr>
      </thead>
      <tbody>
        <tr>
          <th scope="row" class="text-left font-normal text-muted">Value</th>
          <td v-for="k in ABILITY_KEYS" :key="k">{{ c.abilityScores[k] }}</td>
        </tr>
        <tr>
          <th scope="row" class="text-left font-normal text-muted">Save</th>
          <td v-for="k in ABILITY_KEYS" :key="k">
            <span :class="saveBonus(c, k).listed ? 'font-semibold' : 'text-muted'">
              {{ signed(saveBonus(c, k).value) }}
            </span>
          </td>
        </tr>
      </tbody>
    </table>

    <BaseTabs
      v-model="tab"
      label="Stat block view"
      :items="[
        { value: 'offense', label: 'Offense' },
        { value: 'defense', label: 'Defense' },
        { value: 'full', label: 'Full' },
      ]"
    >
      <template #offense>
        <div class="grid gap-4">
          <p v-if="!groups.length" class="text-muted">No offensive abilities are promoted.</p>
          <section v-for="g in groups" :key="g.label" class="grid gap-2">
            <h3 class="text-lg">{{ g.label }}</h3>
            <AbilityCard v-for="a in g.abilities" :key="a.id" :ability="a" :creature="c" />
          </section>
        </div>
      </template>
      <template #defense>
        <div class="grid gap-4">
          <dl class="grid gap-2 sm:grid-cols-2">
            <div>
              <dt class="text-sm text-muted">Resistances</dt>
              <dd>{{ defenseSetText(c.defenses.resistances) }}</dd>
            </div>
            <div>
              <dt class="text-sm text-muted">Immunities</dt>
              <dd>{{ defenseSetText(c.defenses.immunities) }}</dd>
            </div>
            <div>
              <dt class="text-sm text-muted">Vulnerabilities</dt>
              <dd>{{ defenseSetText(c.defenses.vulnerabilities) }}</dd>
            </div>
            <div>
              <dt class="text-sm text-muted">Condition immunities</dt>
              <dd>{{ c.defenses.conditionImmunities?.join(', ') || 'None listed' }}</dd>
            </div>
          </dl>
          <section v-if="c.defenses.conditional?.length" class="grid gap-2">
            <h3 class="text-lg">Conditional defenses (DM decides)</h3>
            <ul class="grid gap-1 text-sm">
              <li v-for="d in c.defenses.conditional" :key="d.id">
                <strong class="capitalize">{{ d.effect }}</strong>
                <template v-if="d.damageTypes"> ({{ d.damageTypes.join(', ') }})</template>:
                {{ d.text }}
              </li>
            </ul>
          </section>
          <section class="grid gap-2">
            <h3 class="text-lg">Defensive abilities</h3>
            <p v-if="!defense.length" class="text-muted">None promoted.</p>
            <AbilityCard v-for="a in defense" :key="a.id" :ability="a" :creature="c" />
          </section>
        </div>
      </template>
      <template #full>
        <div class="grid gap-4">
          <AbilityCard v-for="a in c.abilities" :key="a.id" :ability="a" :creature="c" />
          <section v-if="c.referenceText" class="grid gap-1">
            <h3 class="text-lg">Original stat block</h3>
            <p class="whitespace-pre-wrap text-sm">{{ c.referenceText }}</p>
          </section>
        </div>
      </template>
    </BaseTabs>

    <section v-if="c.resources.length || c.triggers.length" class="grid gap-2">
      <h3 class="text-lg">Resources and cues</h3>
      <ul class="grid gap-1 text-sm">
        <li v-for="r in c.resources" :key="r.id">
          <strong>{{ r.name }}:</strong> {{ resourceText(r) }}
        </li>
        <li v-for="t in c.triggers" :key="t.id" class="text-muted">{{ triggerText(t, c) }}</li>
      </ul>
    </section>
  </div>
</template>
