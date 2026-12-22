<script setup lang="ts">
import { RouterLink } from 'vue-router'
import BaseCard from '@/lib/ui/BaseCard.vue'
</script>

<template>
  <BaseCard as="article" class="max-w-prose">
    <template #header><h1 class="text-2xl">Page not found</h1></template>
    <p class="text-muted">Lorem ipsum dolor sit amet, consectetur adipiscing elit.</p>
    <template #footer>
      <RouterLink to="/" class="underline underline-offset-4">Back to the start</RouterLink>
    </template>
  </BaseCard>
</template>
