<script setup lang="ts">
import { LoaderCircle } from '@lucide/vue'
import { computed } from 'vue'

type Variant = 'primary' | 'secondary' | 'ghost' | 'danger'

const props = withDefaults(
  defineProps<{
    variant?: Variant
    type?: 'button' | 'submit' | 'reset'
    loading?: boolean
    disabled?: boolean
    /** Plain-language reason shown to assistive tech when disabled (e.g. offline). */
    disabledReason?: string
  }>(),
  {
    variant: 'secondary',
    type: 'button',
    loading: false,
    disabled: false,
    disabledReason: undefined,
  },
)

const inactive = computed(() => props.disabled || props.loading)

const variants: Record<Variant, string> = {
  primary: 'bg-primary text-ink hover:bg-primary-hover border-transparent',
  secondary: 'bg-raised text-ink hover:bg-line border-line',
  ghost: 'bg-transparent text-ink hover:bg-raised border-transparent',
  // Danger is never colour-only: callers pair it with an explicit verb label and an icon.
  danger: 'bg-critical-bg text-critical hover:bg-primary border-critical',
}
</script>

<template>
  <button
    :type="type"
    :disabled="inactive"
    :aria-busy="loading || undefined"
    :aria-disabled="inactive || undefined"
    :title="inactive && disabledReason ? disabledReason : undefined"
    class="inline-flex min-h-touch items-center justify-center gap-2 rounded-control border px-4 py-2 text-base font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-50"
    :class="variants[variant]"
  >
    <LoaderCircle v-if="loading" class="size-4 animate-spin" aria-hidden="true" />
    <slot />
    <span v-if="inactive && disabledReason" class="sr-only">{{ disabledReason }}</span>
  </button>
</template>
