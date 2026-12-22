<script setup lang="ts">
import { useRoute } from 'vue-router'
import BaseCard from '@/lib/ui/BaseCard.vue'

/** Phase 0 stub rendered for every feature route until its workstream replaces it. */
const route = useRoute()
</script>

<template>
  <BaseCard as="article" class="max-w-prose">
    <template #header>
      <h1 class="text-2xl">{{ route.meta.title }}</h1>
    </template>
    <p class="text-muted">
      Lorem ipsum dolor sit amet. Placeholder for the
      <strong>{{ route.meta.owner }}</strong> workstream.
    </p>
    <dl class="mt-3 grid grid-cols-[max-content_1fr] gap-x-3 gap-y-1 text-sm">
      <dt class="text-muted">Route</dt>
      <dd class="tabular">{{ route.path }}</dd>
      <dt class="text-muted">Access</dt>
      <dd>{{ route.meta.requires }}</dd>
    </dl>
  </BaseCard>
</template>
