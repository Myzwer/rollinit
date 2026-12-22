<script setup lang="ts">
import { computed } from 'vue'
import type { CreatureDefinitionV1 } from '@/schemas/creature'
import type { CreatureInstance, LiveStateV1 } from '@/schemas/live-state'
import { ABILITY_LABELS, describeTypeSet, formatMod, saveViews, scoreMod } from '../model/abilities'
import AbilityList from './AbilityList.vue'
import type { AbilityKey } from '@/schemas/common'

/** Full: the complete reference, every ability (including reference-only) in source order. */
const props = defineProps<{
  state: LiveStateV1
  def: CreatureDefinitionV1
  creature: CreatureInstance
  disabledReason: string | undefined
}>()

const keys = Object.keys(ABILITY_LABELS) as AbilityKey[]
const speeds = computed(() =>
  Object.entries(props.def.speeds)
    .filter(([k, v]) => k !== 'note' && v !== undefined)
    .map(([k, v]) => (k === 'walk' ? `${v} ft.` : `${k} ${v} ft.`))
    .join(', '),
)
const listedSaves = computed(() =>
  saveViews(props.def)
    .filter((s) => !s.derived)
    .map((s) => `${s.label} ${formatMod(s.value)}`)
    .join(', '),
)
</script>

<template>
  <article class="grid max-w-3xl gap-4">
    <header class="grid gap-1">
      <h3 class="text-xl">{{ def.name }}</h3>
      <p class="text-muted">
        {{ [def.size, def.creatureType].filter(Boolean).join(' ') }}
        <template v-if="def.challengeRating"> · CR {{ def.challengeRating }}</template>
        · Source: {{ def.source.label ?? def.source.kind }}
      </p>
    </header>

    <dl class="grid grid-cols-[max-content_minmax(0,1fr)] gap-x-3 gap-y-1">
      <dt class="text-muted">Armor Class</dt>
      <dd>
        {{ def.ac.value }}<template v-if="def.ac.note"> ({{ def.ac.note }})</template>
      </dd>
      <dt class="text-muted">Hit Points</dt>
      <dd>
        {{ def.hp.average }}<template v-if="def.hp.formula"> ({{ def.hp.formula }})</template>
      </dd>
      <dt class="text-muted">Speed</dt>
      <dd>
        {{ speeds || '—' }}<template v-if="def.speeds.note"> ({{ def.speeds.note }})</template>
      </dd>
      <template v-if="def.initiativeBonus !== undefined">
        <dt class="text-muted">Initiative</dt>
        <dd>{{ formatMod(def.initiativeBonus) }}</dd>
      </template>
    </dl>

    <table class="tabular w-full max-w-xl text-center">
      <thead>
        <tr class="text-sm text-muted">
          <th v-for="k in keys" :key="k" scope="col" class="font-medium">
            {{ ABILITY_LABELS[k] }}
          </th>
        </tr>
      </thead>
      <tbody>
        <tr>
          <td v-for="k in keys" :key="k">
            {{ def.abilityScores[k] }} ({{ formatMod(scoreMod(def.abilityScores[k])) }})
          </td>
        </tr>
      </tbody>
    </table>

    <dl class="grid grid-cols-[max-content_minmax(0,1fr)] gap-x-3 gap-y-1">
      <template v-if="listedSaves">
        <dt class="text-muted">Saving throws</dt>
        <dd>{{ listedSaves }}</dd>
      </template>
      <template v-if="def.skills?.length">
        <dt class="text-muted">Skills</dt>
        <dd>{{ def.skills.map((s) => `${s.name} ${formatMod(s.bonus)}`).join(', ') }}</dd>
      </template>
      <dt class="text-muted">Resistances</dt>
      <dd>{{ describeTypeSet(def.defenses.resistances).text }}</dd>
      <dt class="text-muted">Immunities</dt>
      <dd>{{ describeTypeSet(def.defenses.immunities).text }}</dd>
      <dt class="text-muted">Vulnerabilities</dt>
      <dd>{{ describeTypeSet(def.defenses.vulnerabilities).text }}</dd>
      <template v-if="def.defenses.conditionImmunities?.length">
        <dt class="text-muted">Condition immunities</dt>
        <dd>{{ def.defenses.conditionImmunities.join(', ') }}</dd>
      </template>
      <template v-if="def.senses?.length">
        <dt class="text-muted">Senses</dt>
        <dd>{{ def.senses.join(', ') }}</dd>
      </template>
      <template v-if="def.languages?.length">
        <dt class="text-muted">Languages</dt>
        <dd>{{ def.languages.join(', ') }}</dd>
      </template>
    </dl>

    <section class="grid gap-2" aria-labelledby="full-abilities">
      <h3 id="full-abilities" class="text-lg text-highlight">All abilities</h3>
      <AbilityList
        :state="state"
        :def="def"
        :creature="creature"
        :abilities="def.abilities"
        :disabled-reason="disabledReason"
        expanded
      />
    </section>

    <section v-if="def.flags?.length" class="grid gap-1" aria-labelledby="full-flags">
      <h3 id="full-flags" class="text-lg text-highlight">Import flags</h3>
      <ul class="grid gap-1 text-sm text-attention">
        <li v-for="(f, i) in def.flags" :key="i">{{ f.message }}</li>
      </ul>
    </section>

    <section v-if="def.dmNote || creature.note" class="grid gap-1" aria-labelledby="full-notes">
      <h3 id="full-notes" class="text-lg text-highlight">Notes</h3>
      <p v-if="def.dmNote">{{ def.dmNote }}</p>
      <p v-if="creature.note">{{ creature.note }}</p>
    </section>

    <section v-if="def.referenceText" class="grid gap-1" aria-labelledby="full-reference">
      <h3 id="full-reference" class="text-lg text-highlight">Original reference</h3>
      <p class="whitespace-pre-line text-muted">{{ def.referenceText }}</p>
    </section>
  </article>
</template>
