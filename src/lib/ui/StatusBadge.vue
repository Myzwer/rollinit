<script setup lang="ts">
import {
  Check,
  CircleAlert,
  Clock,
  EyeOff,
  Hourglass,
  Play,
  Skull,
  TriangleAlert,
} from '@lucide/vue'
import { computed, type Component } from 'vue'

/**
 * Status is never colour-only: every status has an icon AND a text label (DESIGN.md).
 */
export type StatusKind =
  | 'current'
  | 'next'
  | 'pending'
  | 'available'
  | 'used'
  | 'defeated'
  | 'hidden'
  | 'attention'
  | 'critical'

const props = defineProps<{ status: StatusKind; label?: string }>()

const META: Record<StatusKind, { text: string; icon: Component; cls: string }> = {
  current: { text: 'Current turn', icon: Play, cls: 'bg-primary text-ink border-primary' },
  next: { text: 'On deck', icon: Clock, cls: 'bg-raised text-highlight border-highlight' },
  pending: {
    text: 'Pending',
    icon: Hourglass,
    cls: 'bg-attention-bg text-attention border-attention',
  },
  available: { text: 'Available', icon: Check, cls: 'bg-success-bg text-success border-success' },
  used: { text: 'Used', icon: Check, cls: 'bg-surface text-muted border-line' },
  defeated: { text: 'Defeated', icon: Skull, cls: 'bg-surface text-muted border-line' },
  hidden: { text: 'Hidden', icon: EyeOff, cls: 'bg-surface text-muted border-line' },
  attention: {
    text: 'Needs attention',
    icon: TriangleAlert,
    cls: 'bg-attention-bg text-attention border-attention',
  },
  critical: {
    text: 'Action required',
    icon: CircleAlert,
    cls: 'bg-critical-bg text-critical border-critical',
  },
}

const meta = computed(() => META[props.status])
</script>

<template>
  <span
    class="inline-flex items-center gap-1 rounded-control border px-2 py-0.5 text-sm font-medium"
    :class="meta.cls"
    :data-status="status"
  >
    <component :is="meta.icon" class="size-4 shrink-0" aria-hidden="true" />
    <span>{{ label ?? meta.text }}</span>
  </span>
</template>
