<script setup lang="ts">
import { WifiOff } from '@lucide/vue'
import { computed } from 'vue'
import { useConnectionStore } from '@/lib/stores/connection'

/** Shown only when the connection needs attention; silent while live (silent-by-default). */
const connection = useConnectionStore()
const visible = computed(() => connection.status !== 'live' && connection.status !== 'connecting')
</script>

<template>
  <div
    v-if="visible"
    role="status"
    class="flex items-center gap-2 border-b border-attention bg-attention-bg px-4 py-2 text-sm text-attention"
  >
    <WifiOff class="size-4 shrink-0" aria-hidden="true" />
    <span>{{ connection.message }}</span>
  </div>
</template>
