<script setup lang="ts">
import { TabsContent, TabsList, TabsRoot, TabsTrigger } from 'reka-ui'
import { computed } from 'vue'
import { useConnectionStore } from '@/lib/stores/connection'
import BaseButton from '@/lib/ui/BaseButton.vue'
import AttentionList from '../components/AttentionList.vue'
import CompletedPanel from '../components/CompletedPanel.vue'
import ConsoleHeader from '../components/ConsoleHeader.vue'
import DamageWorkspace from '../components/DamageWorkspace.vue'
import DefeatDialog from '../components/DefeatDialog.vue'
import EndTurnDialog from '../components/EndTurnDialog.vue'
import InitiativeSidebar from '../components/InitiativeSidebar.vue'
import OverridesPanel from '../components/OverridesPanel.vue'
import ShortcutHelp from '../components/ShortcutHelp.vue'
import StatsWorkspace from '../components/StatsWorkspace.vue'
import TurnFooter from '../components/TurnFooter.vue'
import UrgentPromptDialog from '../components/UrgentPromptDialog.vue'
import { useConsoleShortcuts } from '../composables/useConsoleShortcuts'
import { useDmCommands } from '../composables/useDmCommands'
import { useLiveEncounter } from '../composables/useLiveEncounter'
import { useTurnControl } from '../composables/useTurnControl'
import { buildInitiative } from '../model/initiative'
import { attentionItems, damageAttentionCount, urgentPrompt } from '../model/prompts'
import { useDmConsoleStore, type WorkspaceTab } from '../store'

/**
 * Live DM console: TWO regions only. Left: persistent initiative sidebar with the Next Turn
 * footer. Right: one large workspace (Stats / Damage tabs, or the separate Overrides surface).
 * Every value shown is derived from the authoritative DmSnapshot; every change is a command.
 */
const { dm, wrongRole, snapshots } = useLiveEncounter('console')
const store = useDmConsoleStore()
const connection = useConnectionStore()
const { blockedReason } = useDmCommands()
const turn = useTurnControl(dm)
const shortcuts = useConsoleShortcuts({
  snapshot: dm,
  requestNext: turn.requestNext,
  togglePause: turn.togglePause,
})

const state = computed(() => dm.value?.state ?? null)
const initiative = computed(() => (dm.value ? buildInitiative(dm.value) : null))
const current = computed(() =>
  initiative.value?.entries.find((e) => e.slot.id === initiative.value?.currentSlotId),
)
const next = computed(() =>
  initiative.value?.entries.find((e) => e.slot.id === initiative.value?.nextSlotId),
)
const finished = computed(
  () => state.value?.status === 'completed' || state.value?.status === 'abandoned',
)
const urgent = computed(() =>
  state.value && !finished.value ? urgentPrompt(state.value, store.snoozedPromptIds) : null,
)
const attention = computed(() =>
  state.value && !finished.value ? attentionItems(state.value, urgent.value?.id) : [],
)
const damageCount = computed(() => (state.value ? damageAttentionCount(state.value) : 0))
const tab = computed({
  get: () => store.tab,
  set: (v: WorkspaceTab) => (store.tab = v),
})
const reminderOpen = computed({
  get: () => turn.reminder.value !== null,
  set: (v) => {
    if (!v) turn.reminder.value = null
  },
})
</script>

<template>
  <div class="dm-fill w-full" data-testid="dm-console">
    <p v-if="wrongRole" role="alert" class="p-4 text-critical">
      This view is for the encounter owner.
    </p>
    <div v-else-if="!dm && snapshots.error" role="alert" class="grid justify-items-start gap-2 p-4">
      <p class="text-critical">Could not load the encounter: {{ snapshots.error.message }}</p>
      <BaseButton @click="snapshots.refresh()">Try again</BaseButton>
    </div>
    <p v-else-if="!dm || !state || !initiative" role="status" class="p-4 text-muted">
      Loading encounter…
    </p>

    <div
      v-else
      class="grid w-full md:h-full md:min-h-0 md:grid-rows-[auto_minmax(0,1fr)]"
      :data-connection="connection.status"
    >
      <ConsoleHeader
        :state="state"
        :current-label="current?.label ?? null"
        :disabled-reason="blockedReason"
        :lifecycle-busy="turn.lifecycleBusy.value"
        @toggle-pause="turn.togglePause"
      />

      <div
        class="grid md:min-h-0 md:grid-cols-[minmax(17rem,27%)_minmax(0,1fr)]"
        data-testid="console-regions"
      >
        <aside
          aria-label="Initiative"
          class="grid border-line bg-surface md:min-h-0 md:grid-rows-[minmax(0,1fr)_auto] md:border-r"
          data-region="initiative"
        >
          <div class="md:min-h-0 md:overflow-y-auto">
            <InitiativeSidebar
              :entries="initiative.entries"
              :selection="store.inspection.selection"
              :round="state.round"
              @select="store.select"
            />
          </div>
          <TurnFooter
            v-if="!finished"
            :interlude="turn.interlude.value"
            :next-label="next?.label ?? null"
            :disabled-reason="turn.nextDisabledReason.value"
            :busy="turn.advancing.value"
            :interlude-busy="turn.interludeBusy.value"
            @next="turn.requestNext"
            @use-option="
              (creatureId, abilityId) =>
                turn.resolveInterlude({ kind: 'use', creatureId, abilityId })
            "
            @skip="turn.resolveInterlude({ kind: 'skip' })"
          />
        </aside>

        <section
          aria-label="Workspace"
          class="grid content-start gap-3 p-3 md:min-h-0 md:overflow-y-auto md:p-4"
          data-region="workspace"
        >
          <OverridesPanel
            v-if="store.overridesOpen"
            :snapshot="dm"
            :disabled-reason="blockedReason"
            @toggle-pause="turn.togglePause"
          />
          <CompletedPanel v-else-if="finished" :state="state" :disabled-reason="blockedReason" />
          <template v-else>
            <AttentionList
              v-if="attention.length"
              :items="attention"
              :state="state"
              :disabled-reason="blockedReason"
            />
            <TabsRoot v-model="tab" class="grid content-start gap-3">
              <TabsList aria-label="Workspace" class="flex gap-1 border-b border-line">
                <TabsTrigger
                  value="stats"
                  aria-keyshortcuts="S"
                  class="min-h-touch rounded-t-control px-4 text-muted data-[state=active]:border-b-2 data-[state=active]:border-highlight data-[state=active]:text-ink"
                >
                  Stats
                </TabsTrigger>
                <TabsTrigger
                  value="damage"
                  aria-keyshortcuts="D"
                  data-testid="tab-damage"
                  class="flex min-h-touch items-center gap-2 rounded-t-control px-4 text-muted data-[state=active]:border-b-2 data-[state=active]:border-highlight data-[state=active]:text-ink"
                >
                  Damage
                  <span
                    v-if="damageCount"
                    class="tabular rounded-full bg-attention-bg px-2 text-sm text-attention"
                  >
                    {{ damageCount }}<span class="sr-only"> need review</span>
                  </span>
                </TabsTrigger>
              </TabsList>
              <TabsContent value="stats" class="focus-visible:outline-none">
                <StatsWorkspace :snapshot="dm" :disabled-reason="blockedReason" />
              </TabsContent>
              <TabsContent value="damage" class="focus-visible:outline-none">
                <DamageWorkspace :snapshot="dm" :disabled-reason="blockedReason" />
              </TabsContent>
            </TabsRoot>
          </template>
        </section>
      </div>

      <UrgentPromptDialog
        v-if="urgent"
        :key="urgent.id"
        :prompt="urgent"
        :state="state"
        :disabled-reason="blockedReason"
      />
      <DefeatDialog :state="state" :disabled-reason="blockedReason" />
      <EndTurnDialog
        v-if="turn.reminder.value"
        v-model:open="reminderOpen"
        :abilities="turn.reminder.value.abilities"
        :creature-label="turn.reminder.value.creatureLabel"
        :busy="turn.advancing.value"
        @end-anyway="turn.advance"
      />
    </div>
    <ShortcutHelp v-model:open="store.helpOpen" :shortcuts="shortcuts" />
  </div>
</template>

<style>
/* The console fills the viewport on tablet/desktop; each region scrolls on its own. */
@media (min-width: 48rem) {
  div:has(> main > .dm-fill) {
    height: 100dvh;
  }
  main:has(> .dm-fill) {
    padding: 0;
    overflow: hidden;
    align-content: stretch;
    justify-items: stretch;
  }
  .dm-fill {
    height: 100%;
    min-height: 0;
  }
}
</style>
