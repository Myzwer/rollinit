<script setup lang="ts">
import { ref } from 'vue'
import BaseButton from '@/lib/ui/BaseButton.vue'
import BaseInput from '@/lib/ui/BaseInput.vue'
import BaseTabs from '@/lib/ui/BaseTabs.vue'
import { TACTICAL_GROUPS, type CreatureDefinitionV1 } from '@/schemas/creature'
import { validateCreatureImport, type ImportIssue } from '@/schemas/import'
import { cloneData } from '../core/canonical'
import { TACTICAL_GROUP_LABELS } from '../core/creature-view'
import { parseCreatureText } from '../core/importing'
import IssueList from './IssueList.vue'
import PrepTextarea from './PrepTextarea.vue'

/**
 * Optional editing of an existing library creature (never a from-scratch creation flow).
 * "Details" covers the usual adjustments; "JSON" edits the whole definition. Both go through
 * the shared validator before anything is saved.
 */
const props = defineProps<{
  creature: CreatureDefinitionV1
  privateSourceText: string
  saving: boolean
  serverIssues: ImportIssue[]
}>()
const emit = defineEmits<{
  save: [definition: CreatureDefinitionV1, privateSourceText: string]
  cancel: []
}>()

const mode = ref('details')
const draft = ref<CreatureDefinitionV1>(cloneData(props.creature))
const source = ref(props.privateSourceText)
const json = ref(JSON.stringify(props.creature, null, 2))
const issues = ref<ImportIssue[]>([])

const PRIORITIES = [
  { value: 'core', label: 'Core (prominent)' },
  { value: 'situational', label: 'Situational (collapsed)' },
  { value: 'reference_only', label: 'Reference only (Full view)' },
] as const

function setOptional(key: 'summary' | 'dmNote', value: string) {
  if (value.trim()) draft.value[key] = value
  else delete draft.value[key]
}

function toggle<T extends string>(list: T[], value: T, on: boolean): T[] {
  return on ? [...new Set([...list, value])] : list.filter((v) => v !== value)
}

function saveDetails() {
  const v = validateCreatureImport(draft.value)
  issues.value = v.ok ? [] : v.errors
  if (v.ok) emit('save', v.creature, source.value)
}

function saveJson() {
  const v = parseCreatureText(json.value)
  issues.value = v.ok ? [] : v.errors
  if (v.ok) emit('save', v.creature, source.value)
}
</script>

<template>
  <div class="grid gap-4">
    <BaseTabs
      v-model="mode"
      label="Edit mode"
      :items="[
        { value: 'details', label: 'Details' },
        { value: 'json', label: 'JSON' },
      ]"
    >
      <template #details>
        <form class="grid gap-4" @submit.prevent="saveDetails">
          <BaseInput v-model="draft.name" label="Name" required />
          <PrepTextarea
            :model-value="draft.summary ?? ''"
            label="Summary"
            :rows="2"
            @update:model-value="setOptional('summary', $event)"
          />
          <PrepTextarea
            :model-value="draft.dmNote ?? ''"
            label="DM note"
            :rows="3"
            hint="Your creature-specific reminder. Shown quietly in combat."
            @update:model-value="setOptional('dmNote', $event)"
          />
          <fieldset class="grid gap-3">
            <legend class="mb-1 text-lg font-heading">Ability classification</legend>
            <div
              v-for="(ability, i) in draft.abilities"
              :key="ability.id"
              class="grid gap-2 rounded-control border border-line bg-canvas p-3"
            >
              <p class="font-semibold">{{ ability.name }}</p>
              <fieldset class="flex flex-wrap gap-x-4 gap-y-1">
                <legend class="sr-only">Tactical groups for {{ ability.name }}</legend>
                <label
                  v-for="g in TACTICAL_GROUPS"
                  :key="g"
                  class="inline-flex min-h-touch items-center gap-2 text-sm"
                >
                  <input
                    type="checkbox"
                    class="size-4 accent-primary"
                    :checked="ability.tags.includes(g)"
                    :disabled="!ability.tags.includes(g) && ability.tags.length >= 4"
                    @change="
                      draft.abilities[i]!.tags = toggle(
                        ability.tags,
                        g,
                        ($event.target as HTMLInputElement).checked,
                      )
                    "
                  />
                  {{ TACTICAL_GROUP_LABELS[g] }}
                </label>
              </fieldset>
              <div class="flex flex-wrap items-center gap-4">
                <label
                  v-for="v in ['offense', 'defense'] as const"
                  :key="v"
                  class="inline-flex min-h-touch items-center gap-2 text-sm"
                >
                  <input
                    type="checkbox"
                    class="size-4 accent-primary"
                    :checked="ability.views.includes(v)"
                    @change="
                      draft.abilities[i]!.views = toggle(
                        ability.views,
                        v,
                        ($event.target as HTMLInputElement).checked,
                      )
                    "
                  />
                  Show in {{ v === 'offense' ? 'Offense' : 'Defense' }}
                </label>
                <label class="inline-flex items-center gap-2 text-sm">
                  Priority
                  <select
                    v-model="draft.abilities[i]!.priority"
                    class="min-h-touch rounded-control border border-line bg-canvas px-2 text-ink"
                  >
                    <option v-for="p in PRIORITIES" :key="p.value" :value="p.value">
                      {{ p.label }}
                    </option>
                  </select>
                </label>
              </div>
            </div>
          </fieldset>
          <PrepTextarea
            v-model="source"
            label="Private source text"
            :rows="4"
            hint="Optional. Only you can see it. Clear it to remove."
          />
          <IssueList :issues="issues.length ? issues : serverIssues" title="Not saved" />
          <div class="flex flex-wrap gap-2">
            <BaseButton type="submit" variant="primary" :loading="saving">Save changes</BaseButton>
            <BaseButton variant="ghost" @click="emit('cancel')">Cancel</BaseButton>
          </div>
        </form>
      </template>
      <template #json>
        <form class="grid gap-3" @submit.prevent="saveJson">
          <PrepTextarea
            v-model="json"
            label="Creature definition (JSON)"
            :rows="20"
            monospace
            hint="Validated with the same rules as an import. Invalid JSON is never saved."
          />
          <IssueList :issues="issues.length ? issues : serverIssues" title="Not saved" />
          <div class="flex flex-wrap gap-2">
            <BaseButton type="submit" variant="primary" :loading="saving">Save JSON</BaseButton>
            <BaseButton variant="ghost" @click="emit('cancel')">Cancel</BaseButton>
          </div>
        </form>
      </template>
    </BaseTabs>
  </div>
</template>
