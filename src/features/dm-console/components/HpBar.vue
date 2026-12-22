<script setup lang="ts">
import { computed } from 'vue'
import type { HealthSummary } from '../model/health'

const props = withDefaults(defineProps<{ health: HealthSummary; compact?: boolean }>(), {
  compact: false,
})

const fill = computed(
  () =>
    ({
      healthy: 'bg-success',
      bloodied: 'bg-attention',
      zero: 'bg-critical',
      defeated: 'bg-line',
    })[props.health.state],
)
</script>

<template>
  <div class="grid gap-0.5" :class="compact ? 'min-w-20' : 'min-w-28'">
    <p class="tabular flex items-baseline justify-between gap-2 text-sm">
      <span>
        <span class="font-semibold text-ink">{{ health.current }}</span>
        <span class="text-muted">/{{ health.max }}</span>
        <span v-if="health.temp > 0" class="text-highlight"> +{{ health.temp }} temp</span>
      </span>
      <span v-if="!compact || health.state !== 'healthy'" class="text-xs text-muted">
        {{ health.label }}
      </span>
    </p>
    <div class="h-1.5 overflow-hidden rounded-full bg-canvas" aria-hidden="true">
      <div class="h-full rounded-full" :class="fill" :style="{ width: `${health.ratio * 100}%` }" />
    </div>
  </div>
</template>
