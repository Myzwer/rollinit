<script setup lang="ts">
import { CircleAlert, CircleCheck, Info, TriangleAlert } from '@lucide/vue'
import { computed } from 'vue'

/** Inline message with an icon and text (never colour alone). Errors are announced as alerts. */
const props = withDefaults(
  defineProps<{ tone?: 'info' | 'success' | 'attention' | 'error'; title?: string }>(),
  { tone: 'info', title: undefined },
)

const meta = computed(
  () =>
    ({
      info: { icon: Info, cls: 'border-line bg-surface text-ink' },
      success: { icon: CircleCheck, cls: 'border-success bg-success-bg text-ink' },
      attention: { icon: TriangleAlert, cls: 'border-attention bg-attention-bg text-ink' },
      error: { icon: CircleAlert, cls: 'border-critical bg-critical-bg text-ink' },
    })[props.tone],
)
</script>

<template>
  <div
    class="flex items-start gap-3 rounded-panel border px-4 py-3"
    :class="meta.cls"
    :role="tone === 'error' ? 'alert' : 'status'"
    :data-tone="tone"
  >
    <component :is="meta.icon" class="mt-0.5 size-5 shrink-0" aria-hidden="true" />
    <div class="grid min-w-0 gap-1">
      <p v-if="title" class="font-medium">{{ title }}</p>
      <div class="text-sm"><slot /></div>
    </div>
  </div>
</template>
