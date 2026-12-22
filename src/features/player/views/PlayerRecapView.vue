<script setup lang="ts">
import { Award } from '@lucide/vue'
import { computed } from 'vue'
import { useRoute } from 'vue-router'
import BaseCard from '@/lib/ui/BaseCard.vue'
import PlayerGate from '../components/PlayerGate.vue'
import { usePlayerEncounter } from '../composables/usePlayerEncounter'
import { markView, recapStats } from '../model/view'

/**
 * Optional victory recap from server-derived, authorized data only. Metrics the server could not
 * attribute reliably are omitted; ties name everyone. No ranking during combat.
 */
const route = useRoute()
const encounterId = computed(() => String(route.params.id))
const { snapshot, wrongRole, error, loading } = usePlayerEncounter(encounterId, 'recap')

const recap = computed(() => {
  const s = snapshot.value
  if (!s || !s.public.features.recapEnabled || !s.public.recap) return null
  return {
    title: s.public.recap.title,
    stats: recapStats(s.public, s.public.recap),
    mark: markView(s, s.public.recap),
  }
})
</script>

<template>
  <PlayerGate :snapshot="snapshot" :loading="loading" :error="error" :wrong-role="wrongRole">
    <template #default="{ snapshot: s }">
      <div class="grid w-full max-w-3xl gap-4 justify-self-center">
        <template v-if="recap">
          <header class="grid gap-1 text-center">
            <p class="text-muted">{{ s.public.name }}</p>
            <h1 class="font-heading text-4xl text-highlight sm:text-5xl">{{ recap.title }}</h1>
          </header>
          <BaseCard v-if="recap.mark" as="section" raised aria-labelledby="mark-heading">
            <div class="flex items-center gap-3">
              <Award class="size-8 shrink-0 text-highlight" aria-hidden="true" />
              <div>
                <h2 id="mark-heading" class="text-xl">Make Your Mark</h2>
                <p>
                  <span class="text-highlight">{{ recap.mark.player }}</span>
                  <template v-if="recap.mark.creature"> · {{ recap.mark.creature }}</template>
                </p>
              </div>
            </div>
          </BaseCard>
          <BaseCard as="section" aria-labelledby="stats-heading">
            <template #header><h2 id="stats-heading" class="text-xl">The fight</h2></template>
            <dl class="grid gap-3 sm:grid-cols-2">
              <div
                v-for="stat in recap.stats"
                :key="stat.id"
                class="grid gap-0.5 rounded-control border border-line bg-canvas px-3 py-2"
              >
                <dt class="text-sm text-muted">{{ stat.label }}</dt>
                <dd class="tabular text-lg">{{ stat.value }}</dd>
              </div>
            </dl>
          </BaseCard>
        </template>
        <BaseCard v-else as="section">
          <h1 class="text-2xl">{{ s.public.name }}</h1>
          <p class="text-muted">
            {{
              s.public.status === 'abandoned'
                ? 'The DM ended this encounter.'
                : 'The encounter is over. Thanks for playing.'
            }}
          </p>
        </BaseCard>
      </div>
    </template>
  </PlayerGate>
</template>
