<script setup lang="ts">
import { CopyPlus, Eye, EyeOff, Trash2 } from '@lucide/vue'
import { computed, onMounted, ref, watch } from 'vue'
import BaseButton from '@/lib/ui/BaseButton.vue'
import { useAdapters } from '@/lib/adapters/registry'
import type { LiveStateV1 } from '@/schemas/live-state'
import type { CreatureRecordV1 } from '@/schemas/library'
import { resourceViews } from '../model/abilities'
import { useDmCommands } from '../composables/useDmCommands'
import { useCreatureActions } from '../composables/useCreatureActions'
import ConfirmDialog from './ConfirmDialog.vue'

/** Rare per-creature corrections: visibility, labels, roster, regrouping, HP and resources. */
const props = defineProps<{
  state: LiveStateV1
  initialCreatureId: string | null
  disabledReason: string | undefined
}>()
const { run, isBusy } = useDmCommands()
const actions = useCreatureActions()
const writable = computed(() => props.disabledReason === undefined)
const field =
  'min-h-touch rounded-control border border-line bg-canvas px-2 text-ink disabled:opacity-50'

const creatureId = ref(props.initialCreatureId ?? props.state.creatures[0]?.id ?? '')
const creature = computed(() => props.state.creatures.find((c) => c.id === creatureId.value))
const def = computed(() =>
  creature.value ? props.state.definitions[creature.value.definitionKey] : undefined,
)
const resources = computed(() =>
  creature.value && def.value ? resourceViews(def.value, creature.value) : [],
)
const usedAbilities = computed(() => {
  const c = creature.value
  if (!c || !def.value) return []
  const ids = [...new Set(c.abilityUses.map((u) => u.abilityId))]
  return ids.map((id) => ({
    id,
    name: def.value!.abilities.find((a) => a.id === id)?.name ?? id,
    count: c.abilityUses.filter((u) => u.abilityId === id).length,
  }))
})

// ---- Labels / HP drafts --------------------------------------------------------------------
const label = ref('')
const hpField = ref<'current' | 'max' | 'temp'>('current')
const hpValue = ref('')
const counterDrafts = ref<Record<string, string>>({})
watch(
  creature,
  (c) => {
    label.value = c?.publicLabel ?? ''
    hpValue.value = c ? String(c.hp.current) : ''
    counterDrafts.value = {}
  },
  { immediate: true },
)
watch(hpField, (f) => {
  const c = creature.value
  if (c) hpValue.value = String(c.hp[f])
})
const hpError = ref<string | null>(null)

function setLabel() {
  const c = creature.value
  const text = label.value.trim()
  if (!c || !text || text === c.publicLabel) return
  void run(
    `${c.id}:label`,
    { kind: 'creature.set_public_label', creatureId: c.id, label: text },
    'Player label updated',
  )
}
function setVisibility(visibility: 'visible' | 'hidden') {
  const c = creature.value
  if (!c) return
  void run(
    `${c.id}:visibility`,
    { kind: 'creature.set_visibility', creatureId: c.id, visibility },
    visibility === 'visible' ? `${c.dmLabel} revealed` : `${c.dmLabel} hidden`,
  )
}
function duplicate() {
  const c = creature.value
  if (!c) return
  void run(`${c.id}:duplicate`, { kind: 'creature.duplicate', creatureId: c.id }, 'Duplicated')
}
function setHp() {
  const c = creature.value
  const n = Number(hpValue.value)
  const min = hpField.value === 'max' ? 1 : 0
  if (!c || !Number.isInteger(n) || n < min || n > 100000) {
    hpError.value = `Enter a whole number from ${min}.`
    return
  }
  hpError.value = null
  void run(
    `${c.id}:hp`,
    {
      kind: 'hp.adjust',
      creatureId: c.id,
      change: { kind: 'set', field: hpField.value, value: n },
    },
    `${c.dmLabel} ${hpField.value} HP set to ${n}`,
  )
}
function setCounter(id: string, name: string) {
  const c = creature.value
  const n = Number(counterDrafts.value[id])
  if (!c || !Number.isInteger(n) || n < 0 || n > 999) return
  void actions.setCounter(c, id, n, name)
}

// ---- Remove ------------------------------------------------------------------------------
const removeOpen = ref(false)
async function remove() {
  const c = creature.value
  if (!c) return
  const ok = await run(
    `${c.id}:remove`,
    { kind: 'creature.remove', creatureId: c.id, confirm: true },
    `${c.dmLabel} removed`,
  )
  if (ok) removeOpen.value = false
}

// ---- Regroup -------------------------------------------------------------------------------
const regroupTarget = ref('own')
const regroupInit = ref('')
const otherSlots = computed(() =>
  props.state.slots.filter((s) => s.kind === 'creatures' && s.id !== creature.value?.slotId),
)
function slotName(id: string) {
  const s = props.state.slots.find((x) => x.id === id)
  return (
    s?.creatureIds
      .map((cid) => props.state.creatures.find((c) => c.id === cid)?.dmLabel)
      .join(', ') ?? ''
  )
}
function regroup() {
  const c = creature.value
  if (!c) return
  const n = regroupInit.value.trim() === '' ? null : Number(regroupInit.value)
  if (n !== null && (!Number.isInteger(n) || n < -20 || n > 100)) return
  const target =
    regroupTarget.value === 'own'
      ? ({ kind: 'own_slot', initiative: n } as const)
      : ({ kind: 'join_slot', slotId: regroupTarget.value } as const)
  void run(`${c.id}:regroup`, { kind: 'slot.regroup', creatureId: c.id, target }, 'Regrouped')
}

// ---- Add from library ----------------------------------------------------------------------
const records = ref<CreatureRecordV1[]>([])
const libraryError = ref<string | null>(null)
const add = ref({
  recordId: '',
  count: '1',
  allegiance: 'enemy' as 'enemy' | 'ally',
  visibility: 'hidden' as 'visible' | 'hidden',
  grouping: 'shared' as 'shared' | 'individual',
  initiative: '',
})
onMounted(async () => {
  const res = await useAdapters().library.listCreatures()
  if (res.ok) records.value = res.value
  else libraryError.value = res.error.message
})
function addCreature() {
  const a = add.value
  const count = Number(a.count)
  const init = a.initiative.trim() === '' ? null : Number(a.initiative)
  if (!a.recordId || !Number.isInteger(count) || count < 1 || count > 10) return
  if (init !== null && (!Number.isInteger(init) || init < -20 || init > 100)) return
  void run(
    'creature.add',
    {
      kind: 'creature.add',
      creatureRecordId: a.recordId,
      count,
      allegiance: a.allegiance,
      visibility: a.visibility,
      grouping: a.grouping,
      initiative: init,
    },
    'Creature added',
  )
}
</script>

<template>
  <div class="grid gap-4">
    <label class="grid max-w-md gap-1 text-sm">
      Creature
      <select v-model="creatureId" :class="field" data-testid="override-creature">
        <option v-for="c in state.creatures" :key="c.id" :value="c.id">
          {{ c.dmLabel }}{{ c.visibility === 'hidden' ? ' (hidden)' : ''
          }}{{ c.defeat === 'confirmed' ? ' (defeated)' : '' }}
        </option>
      </select>
    </label>

    <template v-if="creature && def">
      <div class="grid gap-3 lg:grid-cols-2">
        <fieldset class="grid content-start gap-2 rounded-panel border border-line p-3">
          <legend class="px-1 font-semibold">Visibility and label</legend>
          <div class="flex flex-wrap gap-2">
            <BaseButton
              v-if="creature.visibility === 'hidden'"
              variant="primary"
              :disabled="!writable"
              :disabled-reason="disabledReason"
              @click="setVisibility('visible')"
            >
              <Eye class="size-4" aria-hidden="true" />Reveal to players
            </BaseButton>
            <BaseButton
              v-else
              :disabled="!writable"
              :disabled-reason="disabledReason"
              @click="setVisibility('hidden')"
            >
              <EyeOff class="size-4" aria-hidden="true" />Hide from players
            </BaseButton>
          </div>
          <form class="flex flex-wrap items-end gap-2" @submit.prevent="setLabel">
            <label class="grid gap-1 text-sm">
              Player-facing label
              <input v-model="label" maxlength="120" :class="field" />
            </label>
            <BaseButton type="submit" :disabled="!writable">Save label</BaseButton>
          </form>
          <p class="text-xs text-muted">
            DM name “{{ creature.dmLabel }}” never changes in combat.
          </p>
        </fieldset>

        <fieldset class="grid content-start gap-2 rounded-panel border border-line p-3">
          <legend class="px-1 font-semibold">Hit points</legend>
          <p class="tabular text-sm text-muted">
            Now {{ creature.hp.current }}/{{ creature.hp.max }}, temp {{ creature.hp.temp }}
          </p>
          <form class="flex flex-wrap items-end gap-2" @submit.prevent="setHp">
            <label class="grid gap-1 text-sm">
              Field
              <select v-model="hpField" :class="field">
                <option value="current">Current HP</option>
                <option value="max">Max HP</option>
                <option value="temp">Temp HP</option>
              </select>
            </label>
            <label class="grid gap-1 text-sm">
              Value
              <input v-model="hpValue" inputmode="numeric" :class="[field, 'tabular w-24']" />
            </label>
            <BaseButton type="submit" :disabled="!writable" :loading="isBusy(`${creature.id}:hp`)">
              Set
            </BaseButton>
          </form>
          <p v-if="hpError" role="alert" class="text-sm text-critical">{{ hpError }}</p>
          <p class="text-xs text-muted">
            Recorded as a checkpoint in the damage history. Earlier entries are not rewritten.
          </p>
        </fieldset>

        <fieldset
          v-if="resources.length || usedAbilities.length"
          class="grid content-start gap-2 rounded-panel border border-line p-3"
        >
          <legend class="px-1 font-semibold">Resources and uses</legend>
          <ul class="grid gap-2">
            <li v-for="r in resources" :key="r.id" class="flex flex-wrap items-end gap-2">
              <span class="min-w-40 text-sm">
                {{ r.name }} <span class="tabular text-muted">({{ r.display }})</span>
              </span>
              <template v-if="r.control === 'counter'">
                <input
                  v-model="counterDrafts[r.id]"
                  inputmode="numeric"
                  :aria-label="`${r.name} value`"
                  :placeholder="r.state?.kind === 'counter' ? String(r.state.current) : ''"
                  :class="[field, 'tabular w-20']"
                />
                <BaseButton :disabled="!writable" @click="setCounter(r.id, r.name)">Set</BaseButton>
              </template>
              <template v-else-if="r.control === 'recharge' && r.state?.kind === 'recharge'">
                <BaseButton
                  :disabled="!writable"
                  @click="actions.setRecharge(creature, r.id, !r.state.ready, r.name)"
                >
                  Mark {{ r.state.ready ? 'spent' : 'ready' }}
                </BaseButton>
              </template>
            </li>
          </ul>
          <ul v-if="usedAbilities.length" class="grid gap-1">
            <li v-for="u in usedAbilities" :key="u.id" class="flex items-center gap-2 text-sm">
              <span class="flex-1">{{ u.name }} · used {{ u.count }}×</span>
              <BaseButton
                variant="ghost"
                :disabled="!writable"
                @click="
                  run(
                    `${creature.id}:use:${u.id}`,
                    { kind: 'ability.undo_use', creatureId: creature.id, abilityId: u.id },
                    `${u.name} use undone`,
                  )
                "
              >
                Undo last use
              </BaseButton>
            </li>
          </ul>
          <BaseButton
            v-if="creature.concentration"
            variant="ghost"
            class="w-fit"
            :disabled="!writable"
            @click="actions.endConcentration(creature)"
          >
            End concentration ({{ creature.concentration.label }})
          </BaseButton>
        </fieldset>

        <fieldset class="grid content-start gap-2 rounded-panel border border-line p-3">
          <legend class="px-1 font-semibold">Initiative group</legend>
          <form class="flex flex-wrap items-end gap-2" @submit.prevent="regroup">
            <label class="grid gap-1 text-sm">
              Move to
              <select v-model="regroupTarget" :class="field">
                <option value="own">Its own initiative slot</option>
                <option v-for="s in otherSlots" :key="s.id" :value="s.id">
                  Join: {{ slotName(s.id) }}
                </option>
              </select>
            </label>
            <label v-if="regroupTarget === 'own'" class="grid gap-1 text-sm">
              Initiative
              <input v-model="regroupInit" inputmode="numeric" :class="[field, 'tabular w-20']" />
            </label>
            <BaseButton type="submit" :disabled="!writable">Regroup</BaseButton>
          </form>
        </fieldset>

        <fieldset class="grid content-start gap-2 rounded-panel border border-line p-3">
          <legend class="px-1 font-semibold">Roster</legend>
          <div class="flex flex-wrap gap-2">
            <BaseButton :disabled="!writable" @click="duplicate">
              <CopyPlus class="size-4" aria-hidden="true" />Duplicate
            </BaseButton>
            <BaseButton variant="danger" :disabled="!writable" @click="removeOpen = true">
              <Trash2 class="size-4" aria-hidden="true" />Remove…
            </BaseButton>
          </div>
          <p class="text-xs text-muted">Library definitions are never changed from here.</p>
        </fieldset>
      </div>

      <ConfirmDialog
        v-model:open="removeOpen"
        :title="`Remove ${creature.dmLabel}?`"
        description="Removes it from this encounter. To take it out of the fight but keep it restorable, confirm defeat instead."
        confirm-label="Remove creature"
        :busy="isBusy(`${creature.id}:remove`)"
        :disabled-reason="disabledReason"
        @confirm="remove"
      />
    </template>

    <fieldset class="grid content-start gap-2 rounded-panel border border-line p-3">
      <legend class="px-1 font-semibold">Add from library</legend>
      <p v-if="libraryError" role="alert" class="text-sm text-critical">{{ libraryError }}</p>
      <form class="flex flex-wrap items-end gap-2" @submit.prevent="addCreature">
        <label class="grid gap-1 text-sm">
          Creature
          <select v-model="add.recordId" :class="field" required>
            <option value="" disabled>Choose</option>
            <option v-for="r in records" :key="r.id" :value="r.id">{{ r.definition.name }}</option>
          </select>
        </label>
        <label class="grid gap-1 text-sm">
          Count
          <input v-model="add.count" inputmode="numeric" :class="[field, 'tabular w-16']" />
        </label>
        <label class="grid gap-1 text-sm">
          Side
          <select v-model="add.allegiance" :class="field">
            <option value="enemy">Enemy</option>
            <option value="ally">Ally</option>
          </select>
        </label>
        <label class="grid gap-1 text-sm">
          Starts
          <select v-model="add.visibility" :class="field">
            <option value="hidden">Hidden</option>
            <option value="visible">Visible</option>
          </select>
        </label>
        <label class="grid gap-1 text-sm">
          Initiative
          <select v-model="add.grouping" :class="field">
            <option value="shared">Shared</option>
            <option value="individual">Individual</option>
          </select>
        </label>
        <label class="grid gap-1 text-sm">
          Value
          <input v-model="add.initiative" inputmode="numeric" :class="[field, 'tabular w-16']" />
        </label>
        <BaseButton type="submit" :disabled="!writable || !add.recordId">Add</BaseButton>
      </form>
    </fieldset>
  </div>
</template>
