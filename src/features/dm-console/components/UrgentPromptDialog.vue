<script setup lang="ts">
import { computed } from 'vue'
import BaseButton from '@/lib/ui/BaseButton.vue'
import BaseDialog from '@/lib/ui/BaseDialog.vue'
import type { LiveStateV1 } from '@/schemas/live-state'
import type { Prompt } from '@/schemas/prompts'
import { formatMod } from '../model/abilities'
import { PROMPT_TITLES } from '../model/prompts'
import { useDmCommands } from '../composables/useDmCommands'
import { useDmConsoleStore } from '../store'

/**
 * The single urgent, dismissible modal (time-sensitive decisions such as concentration).
 * Closing it without a decision keeps the prompt open in the attention list; "Defer" records an
 * explicit deferral on the server. It never disappears unresolved.
 */
const props = defineProps<{
  prompt: Prompt
  state: LiveStateV1
  disabledReason: string | undefined
}>()
const store = useDmConsoleStore()
const { run, isBusy } = useDmCommands()

const open = computed({
  get: () => true,
  set: (v) => {
    if (!v) store.snooze(props.prompt.id)
  },
})
const creature = computed(() => props.state.creatures.find((c) => c.id === props.prompt.creatureId))
const damage = computed(() => {
  const p = props.prompt
  if (p.kind !== 'concentration_check') return null
  const e = props.state.ledger.find((l) => l.id === p.damageEntryId)
  return e?.kind === 'damage' ? (e.effective?.total ?? null) : null
})
const title = computed(
  () => `${PROMPT_TITLES[props.prompt.kind]}${creature.value ? `: ${creature.value.dmLabel}` : ''}`,
)
const busy = computed(() => isBusy(`prompt:${props.prompt.id}`))
const writable = computed(() => props.disabledReason === undefined)

function resolve(
  outcome:
    | 'maintained'
    | 'lost'
    | 'recharged'
    | 'not_recharged'
    | 'acknowledged'
    | 'continued'
    | 'reviewed',
  label: string,
) {
  void run(
    `prompt:${props.prompt.id}`,
    { kind: 'prompt.resolve', promptId: props.prompt.id, resolution: { outcome } },
    label,
  )
}
function defer() {
  void run(
    `prompt:${props.prompt.id}`,
    { kind: 'prompt.defer', promptId: props.prompt.id },
    'Deferred',
  )
}
</script>

<template>
  <BaseDialog v-model:open="open" :title="title">
    <div
      v-if="prompt.kind === 'concentration_check'"
      class="grid gap-3"
      data-testid="concentration-prompt"
    >
      <dl class="tabular grid grid-cols-3 gap-2 text-center">
        <div class="rounded-panel border border-line bg-surface p-2">
          <dt class="text-sm text-muted">Save DC</dt>
          <dd class="text-3xl font-semibold">{{ prompt.dc }}</dd>
        </div>
        <div class="rounded-panel border border-line bg-surface p-2">
          <dt class="text-sm text-muted">CON save</dt>
          <dd class="text-3xl font-semibold">
            {{ prompt.conSaveBonus === null ? '?' : formatMod(prompt.conSaveBonus) }}
          </dd>
        </div>
        <div class="rounded-panel border border-line bg-surface p-2">
          <dt class="text-sm text-muted">Needs d20</dt>
          <dd class="text-3xl font-semibold">
            {{ prompt.neededRoll === null ? '—' : `${prompt.neededRoll}+` }}
          </dd>
        </div>
      </dl>
      <p class="text-sm text-muted">
        <template v-if="damage !== null">From {{ damage }} damage taken in one hit. </template>
        <template v-if="creature?.concentration">
          Concentrating on {{ creature.concentration.label }}.
        </template>
        Roll the save at the table; meeting the DC maintains it.
      </p>
    </div>
    <p v-else-if="prompt.kind === 'cue' || prompt.kind === 'ongoing_effect'">{{ prompt.text }}</p>
    <p v-else-if="prompt.kind === 'recharge_check'">
      Roll a d6: recharges on {{ prompt.threshold }}–6.
    </p>
    <template #actions>
      <BaseButton :disabled="!writable || busy" @click="defer">Defer</BaseButton>
      <template v-if="prompt.kind === 'concentration_check'">
        <BaseButton
          variant="danger"
          :disabled="!writable || busy"
          :disabled-reason="disabledReason"
          @click="resolve('lost', 'Concentration lost')"
        >
          Lost
        </BaseButton>
        <BaseButton
          variant="primary"
          :disabled="!writable || busy"
          :disabled-reason="disabledReason"
          data-testid="concentration-maintained"
          @click="resolve('maintained', 'Concentration maintained')"
        >
          Maintained
        </BaseButton>
      </template>
      <template v-else-if="prompt.kind === 'recharge_check'">
        <BaseButton
          :disabled="!writable || busy"
          @click="resolve('not_recharged', 'Not recharged')"
        >
          Not recharged
        </BaseButton>
        <BaseButton
          variant="primary"
          :disabled="!writable || busy"
          @click="resolve('recharged', 'Recharged')"
        >
          Recharged
        </BaseButton>
      </template>
      <BaseButton
        v-else
        variant="primary"
        :disabled="!writable || busy"
        @click="resolve('acknowledged', 'Acknowledged')"
      >
        Got it
      </BaseButton>
    </template>
  </BaseDialog>
</template>
