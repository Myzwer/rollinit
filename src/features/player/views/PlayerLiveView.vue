<script setup lang="ts">
import { Crosshair } from '@lucide/vue'
import { computed, ref, watch } from 'vue'
import { useRoute } from 'vue-router'
import { useShortcuts } from '@/lib/shortcuts/useShortcuts'
import BaseDrawer from '@/lib/ui/BaseDrawer.vue'
import StatusBadge from '@/lib/ui/StatusBadge.vue'
import CreatureJournal from '../components/CreatureJournal.vue'
import DamageCart from '../components/DamageCart.vue'
import InitiativeList from '../components/InitiativeList.vue'
import IntelPanel from '../components/IntelPanel.vue'
import NicknameEditor from '../components/NicknameEditor.vue'
import PlayerGate from '../components/PlayerGate.vue'
import PrivateNotes from '../components/PrivateNotes.vue'
import SuggestDialog from '../components/SuggestDialog.vue'
import SuggestionCard from '../components/SuggestionCard.vue'
import SuggestionOptOut from '../components/SuggestionOptOut.vue'
import TurnStatusBar from '../components/TurnStatusBar.vue'
import { usePlayerEncounter } from '../composables/usePlayerEncounter'
import { creatureViews } from '../model/view'
import { usePlayerUiStore } from '../stores/playerUi'

/**
 * Live player companion. Desktop/tablet: initiative on the left, the selected creature (shared
 * name, confirmed damage, party guesses, journal) and the damage cart on the right. Narrow
 * screens stack the same regions. Selecting a creature never affects the turn.
 */
const route = useRoute()
const encounterId = computed(() => String(route.params.id))
const { snapshot, wrongRole, error, loading } = usePlayerEncounter(encounterId, 'live')
const ui = usePlayerUiStore()

const notesOpen = ref(false)
const suggestOpen = ref(false)
const cart = ref<InstanceType<typeof DamageCart> | null>(null)

const creatures = computed(() => (snapshot.value ? creatureViews(snapshot.value) : []))
const selected = computed(
  () => creatures.value.find((c) => c.publicId === ui.selectedCreatureId) ?? null,
)
const unlocked = computed(() => snapshot.value?.public.features.collaborationUnlocked ?? false)
const suggestEnabled = computed(() => {
  const pub = snapshot.value?.public
  return (
    !!pub &&
    pub.features.suggestionsEnabled &&
    pub.features.collaborationUnlocked &&
    pub.status === 'active'
  )
})

/** Default to the first enemy that can take damage; drop a selection that is no longer visible. */
watch(
  creatures,
  (list) => {
    if (selected.value) return
    const first =
      list.find((c) => c.allegiance === 'enemy' && c.targetable && !c.defeated) ??
      list.find((c) => c.targetable) ??
      list[0]
    ui.select(first?.publicId ?? null)
  },
  { immediate: true },
)

useShortcuts([
  {
    id: 'player.damage',
    key: 'd',
    description: 'Focus the damage amount',
    handler: () => cart.value?.focusAmount(),
    enabled: () => selected.value !== null,
  },
  {
    id: 'player.notes',
    key: 'n',
    description: 'Open my notes',
    handler: () => (notesOpen.value = true),
  },
])
</script>

<template>
  <PlayerGate :snapshot="snapshot" :loading="loading" :error="error" :wrong-role="wrongRole">
    <template #default="{ snapshot: s }">
      <div class="grid w-full gap-4 justify-self-stretch">
        <h1 class="sr-only">{{ s.public.name }}</h1>
        <TurnStatusBar
          :snapshot="s"
          :suggest-enabled="suggestEnabled"
          @notes="notesOpen = true"
          @suggest="suggestOpen = true"
        />
        <SuggestionCard :snapshot="s" />

        <div
          class="grid items-start gap-4 md:grid-cols-[minmax(13rem,16rem)_minmax(0,1fr)] lg:grid-cols-[minmax(15rem,20rem)_minmax(0,1fr)]"
        >
          <aside
            class="rounded-panel border border-line bg-canvas p-3 md:sticky md:top-0 md:max-h-[calc(100dvh-12rem)] md:overflow-y-auto"
          >
            <InitiativeList :snapshot="s" :selected="ui.selectedCreatureId" @select="ui.select" />
          </aside>

          <section
            v-if="selected"
            aria-label="Selected creature"
            class="grid gap-4 xl:grid-cols-[minmax(0,1fr)_minmax(20rem,26rem)] xl:grid-rows-[auto_1fr] xl:items-start"
          >
            <header
              class="flex flex-wrap items-start justify-between gap-3 rounded-panel border border-line bg-surface p-4 xl:col-start-1 xl:row-start-1"
            >
              <NicknameEditor :snapshot="s" :creature="selected" :unlocked="unlocked" />
              <div class="grid justify-items-end">
                <p class="text-sm text-muted">Damage taken</p>
                <p class="tabular font-heading text-4xl leading-none" aria-live="polite">
                  {{ selected.confirmedDamage }}
                </p>
              </div>
              <div
                v-if="selected.defeated || selected.allegiance === 'ally'"
                class="flex basis-full flex-wrap gap-2"
              >
                <StatusBadge v-if="selected.defeated" status="defeated" />
                <span
                  v-if="selected.allegiance === 'ally'"
                  class="rounded-control border border-line px-2 py-0.5 text-sm text-muted"
                >
                  Ally
                </span>
              </div>
            </header>
            <div class="xl:sticky xl:top-0 xl:col-start-2 xl:row-span-2 xl:row-start-1">
              <DamageCart ref="cart" :snapshot="s" :creature="selected" />
            </div>
            <div
              class="grid content-start gap-5 rounded-panel border border-line bg-surface p-4 xl:col-start-1 xl:row-start-2"
            >
              <IntelPanel :snapshot="s" :creature="selected" :unlocked="unlocked" />
              <CreatureJournal :snapshot="s" :creature="selected" :unlocked="unlocked" />
            </div>
          </section>
          <section
            v-else
            class="grid place-items-center gap-2 rounded-panel border border-dashed border-line p-8 text-center text-muted"
          >
            <Crosshair class="size-8" aria-hidden="true" />
            <p>No creatures are visible yet. When the DM reveals them, pick one to log damage.</p>
          </section>
        </div>

        <BaseDrawer
          v-model:open="notesOpen"
          side="right"
          title="My notes"
          description="Private to you."
        >
          <div class="grid gap-6">
            <PrivateNotes :snapshot="s" />
            <SuggestionOptOut v-if="s.public.features.suggestionsEnabled" :snapshot="s" />
          </div>
        </BaseDrawer>
        <SuggestDialog v-model:open="suggestOpen" :snapshot="s" />
      </div>
    </template>
  </PlayerGate>
</template>
