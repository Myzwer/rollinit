<script setup lang="ts">
import { LoaderCircle } from '@lucide/vue'
import { RouterLink } from 'vue-router'
import BaseCard from '@/lib/ui/BaseCard.vue'
import type { PlayerSnapshot } from '@/schemas/contracts'
import type { ApiError } from '@/schemas/errors'
import { playerMessage } from '../model/messages'

/** Loading / failure / wrong-account states shared by every player screen. */
defineProps<{
  snapshot: PlayerSnapshot | null
  loading: boolean
  error: ApiError | null
  wrongRole: boolean
}>()
</script>

<template>
  <slot v-if="snapshot" :snapshot="snapshot" />
  <BaseCard v-else-if="wrongRole" as="section" class="max-w-prose justify-self-center">
    <template #header><h1 class="text-xl">This is the player view</h1></template>
    <p class="text-muted">You are signed in as the DM. Open the encounter from the DM console.</p>
  </BaseCard>
  <BaseCard v-else-if="error" as="section" class="max-w-prose justify-self-center" role="alert">
    <template #header><h1 class="text-xl">Could not load the encounter</h1></template>
    <p>{{ playerMessage(error) }}</p>
    <template #footer>
      <RouterLink :to="{ name: 'join' }" class="text-highlight underline">
        Join with a code
      </RouterLink>
    </template>
  </BaseCard>
  <p v-else class="flex items-center gap-2 justify-self-center text-muted" role="status">
    <LoaderCircle class="size-5 animate-spin" aria-hidden="true" />
    Loading the encounter…
  </p>
</template>
