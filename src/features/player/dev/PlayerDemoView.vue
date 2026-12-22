<script setup lang="ts">
import { computed, ref } from 'vue'
import { useRouter } from 'vue-router'
import { createMockAdapters, type FixtureScenario } from '@/lib/adapters/mock'
import { setAdapters } from '@/lib/adapters/registry'
import type { Adapters } from '@/lib/adapters/types'
import { useIdentityStore } from '@/lib/stores/identity'
import { useSnapshotStore } from '@/lib/stores/snapshot'
import BaseButton from '@/lib/ui/BaseButton.vue'
import BaseCard from '@/lib/ui/BaseCard.vue'
import type { ConnectionStatus } from '@/schemas/contracts'
import { screenFor } from '../model/view'
import { usePlayerUiStore } from '../stores/playerUi'

/**
 * DEVELOPMENT ONLY (route registered when import.meta.env.DEV). Swaps the shared adapter
 * registry to player-role mock adapters for a chosen fixture scenario and seat, so the player
 * screens can be exercised before the real backend exists. Mock commands are validated and
 * receipted but do not change fixture state (no game logic runs in the mocks).
 */
const router = useRouter()

const SCENARIOS: { id: FixtureScenario; label: string }[] = [
  { id: 'skirmishLobby', label: 'Lobby: initiative collection' },
  { id: 'skirmishRound1', label: 'Round 1: progressive reveal, raiders acting' },
  { id: 'skirmishPaused', label: 'Round 1: paused by the DM' },
  { id: 'skirmishRound2', label: 'Round 2: full order, collaboration unlocked' },
  { id: 'skirmishPendingDamage', label: 'Round 2: pending damage, revealed reinforcement' },
  { id: 'soloLegendaryInterlude', label: 'Solo boss: between-turn interlude' },
  { id: 'skirmishCompleted', label: 'Completed: victory recap with award' },
]
const SEATS = ['Character One', 'Character Two', 'Character Three']

const scenario = ref<FixtureScenario>('skirmishRound2')
const seat = ref(0)
const connection = ref<ConnectionStatus>('live')
const suggestionNow = ref(false)
const canSuggest = computed(() => scenario.value === 'skirmishRound2' && seat.value === 0)

/** Demo-only: retarget the fixture suggestion to the current round so the turn-start card shows. */
function withSuggestionNow(adapters: Adapters): Adapters {
  return {
    ...adapters,
    snapshots: {
      fetch: async (id) => {
        const res = await adapters.snapshots.fetch(id)
        if (!res.ok || res.value.role !== 'player') return res
        const s = structuredClone(res.value)
        s.collab.suggestions = s.collab.suggestions.map((x) => ({
          ...x,
          targetRound: s.public.round,
          status: 'delivered' as const,
        }))
        return { ok: true, value: s }
      },
    },
  }
}

async function open(join = false) {
  const mock = createMockAdapters({
    role: 'player',
    scenario: scenario.value,
    seatIndex: seat.value,
  })
  mock.control.setConnection(connection.value)
  setAdapters(
    suggestionNow.value && canSuggest.value ? withSuggestionNow(mock.adapters) : mock.adapters,
  )
  useSnapshotStore().disconnect()
  usePlayerUiStore().select(null)
  await useIdentityStore().refresh()
  if (join) {
    await router.push({ name: 'join-code', params: { code: 'DEMOCODE1234' } })
    return
  }
  const res = await mock.adapters.snapshots.fetch('demo')
  if (!res.ok || res.value.role !== 'player') return
  const screen = screenFor(res.value.public.status)
  const name = screen === 'lobby' ? 'play-lobby' : screen === 'recap' ? 'play-recap' : 'play-live'
  await router.push({ name, params: { id: res.value.encounterId } })
}
</script>

<template>
  <BaseCard as="section" class="w-full max-w-2xl justify-self-center">
    <template #header>
      <h1 class="text-2xl">
        Player demo <span class="text-base text-muted">(development only)</span>
      </h1>
    </template>
    <div class="grid gap-4">
      <fieldset class="grid gap-1">
        <legend class="mb-1 font-medium">Scenario</legend>
        <label v-for="s in SCENARIOS" :key="s.id" class="flex min-h-touch items-center gap-2">
          <input v-model="scenario" type="radio" name="scenario" :value="s.id" /> {{ s.label }}
        </label>
      </fieldset>
      <fieldset class="grid gap-1">
        <legend class="mb-1 font-medium">Seat</legend>
        <label v-for="(name, i) in SEATS" :key="name" class="flex min-h-touch items-center gap-2">
          <input v-model="seat" type="radio" name="seat" :value="i" /> {{ name }}
        </label>
      </fieldset>
      <label class="grid gap-1">
        <span class="font-medium">Connection</span>
        <select
          v-model="connection"
          class="min-h-touch rounded-control border border-line bg-canvas px-2"
        >
          <option value="live">Live</option>
          <option value="reconnecting">Reconnecting</option>
          <option value="offline">Offline</option>
        </select>
      </label>
      <label class="flex min-h-touch items-center gap-2" :class="canSuggest ? '' : 'opacity-50'">
        <input v-model="suggestionNow" type="checkbox" :disabled="!canSuggest" />
        Deliver the fixture suggestion this turn (Round 2, Character One)
      </label>
      <div class="flex flex-wrap gap-2">
        <BaseButton variant="primary" @click="open()">Open player view</BaseButton>
        <BaseButton @click="open(true)">Open join flow</BaseButton>
      </div>
    </div>
  </BaseCard>
</template>
