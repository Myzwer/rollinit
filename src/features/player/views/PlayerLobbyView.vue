<script setup lang="ts">
import { Check, Dices, Hourglass } from '@lucide/vue'
import { computed, ref, watch } from 'vue'
import { useRoute } from 'vue-router'
import { useConnectionStore } from '@/lib/stores/connection'
import BaseButton from '@/lib/ui/BaseButton.vue'
import BaseCard from '@/lib/ui/BaseCard.vue'
import BaseInput from '@/lib/ui/BaseInput.vue'
import type { PlayerSnapshot } from '@/schemas/contracts'
import PlayerGate from '../components/PlayerGate.vue'
import PrivateNotes from '../components/PrivateNotes.vue'
import SuggestionOptOut from '../components/SuggestionOptOut.vue'
import { sendPlayerCommand } from '../composables/usePlayerCommand'
import { usePlayerEncounter } from '../composables/usePlayerEncounter'
import { participantName } from '../model/view'

/**
 * Player lobby: submit (and edit) your own physical initiative total while the DM sets up.
 * No order, no other totals and no creatures are shown. The DM begins combat.
 */
const route = useRoute()
const encounterId = computed(() => String(route.params.id))
const { snapshot, wrongRole, error, loading } = usePlayerEncounter(encounterId, 'lobby')
const connection = useConnectionStore()

const value = ref('')
const editing = ref(false)
const saving = ref(false)
const fieldError = ref<string | undefined>()
const sendError = ref<string | null>(null)

watch(
  () => snapshot.value?.seat.initiative,
  (init) => {
    if (init?.value != null && !editing.value) value.value = String(init.value)
    if (init && !init.submitted) editing.value = true
  },
  { immediate: true },
)

async function submit(s: PlayerSnapshot) {
  const text = value.value.trim()
  const n = Number(text)
  if (!/^-?\d+$/.test(text) || n < -20 || n > 100) {
    fieldError.value = 'Enter your initiative total as a whole number (−20 to 100).'
    return
  }
  fieldError.value = undefined
  sendError.value = null
  saving.value = true
  const res = await sendPlayerCommand(s.encounterId, { kind: 'initiative.submit', initiative: n })
  saving.value = false
  if (res.ok) editing.value = false
  else sendError.value = res.message
}
</script>

<template>
  <PlayerGate :snapshot="snapshot" :loading="loading" :error="error" :wrong-role="wrongRole">
    <template #default="{ snapshot: s }">
      <div class="grid w-full max-w-5xl gap-4 justify-self-center md:grid-cols-2">
        <BaseCard as="section" class="md:col-span-2" aria-labelledby="lobby-heading">
          <h1 id="lobby-heading" class="text-2xl">{{ s.public.name }}</h1>
          <p class="text-muted">
            You are playing
            <span class="text-ink">{{ participantName(s.public, s.seat.participantId) }}</span>. The
            DM will start combat when the table is ready.
          </p>
        </BaseCard>

        <BaseCard as="section" aria-labelledby="init-heading">
          <template #header>
            <h2 id="init-heading" class="flex items-center gap-2 text-xl">
              <Dices class="size-5 text-highlight" aria-hidden="true" /> Your initiative
            </h2>
          </template>
          <form v-if="editing" class="grid gap-3" novalidate @submit.prevent="submit(s)">
            <BaseInput
              v-model="value"
              label="Initiative total (roll + bonus)"
              inputmode="numeric"
              :error="fieldError"
              required
            />
            <div class="flex flex-wrap gap-2">
              <BaseButton
                type="submit"
                variant="primary"
                :loading="saving"
                :disabled="!connection.writesAllowed"
                disabled-reason="Offline."
              >
                Submit initiative
              </BaseButton>
              <BaseButton
                v-if="s.seat.initiative.submitted"
                variant="ghost"
                @click="editing = false"
              >
                Cancel
              </BaseButton>
            </div>
          </form>
          <div v-else class="flex flex-wrap items-center gap-4">
            <p class="tabular font-heading text-5xl" aria-label="Your submitted initiative">
              {{ s.seat.initiative.value }}
            </p>
            <p class="flex items-center gap-1 text-success">
              <Check class="size-5" aria-hidden="true" /> Submitted
            </p>
            <BaseButton variant="ghost" class="ml-auto" @click="editing = true">Change</BaseButton>
          </div>
          <p v-if="sendError" role="alert" class="mt-2 text-sm text-critical">{{ sendError }}</p>
          <p class="mt-3 flex items-center gap-2 text-sm text-muted" role="status">
            <Hourglass class="size-4" aria-hidden="true" />
            Waiting for the DM to begin combat. You can change your number until then.
          </p>
        </BaseCard>

        <BaseCard as="section" aria-labelledby="party-heading">
          <template #header><h2 id="party-heading" class="text-xl">At the table</h2></template>
          <ul class="grid gap-1">
            <li v-for="p in s.public.participants" :key="p.id" class="flex items-center gap-2">
              <span>{{ p.displayName }}</span>
              <span v-if="p.id === s.seat.participantId" class="text-sm text-highlight">You</span>
            </li>
          </ul>
          <div v-if="s.public.features.suggestionsEnabled" class="mt-4 border-t border-line pt-3">
            <SuggestionOptOut :snapshot="s" />
          </div>
        </BaseCard>

        <BaseCard as="section" class="md:col-span-2">
          <PrivateNotes :snapshot="s" />
        </BaseCard>
      </div>
    </template>
  </PlayerGate>
</template>
