<script setup lang="ts">
import { RouterLink, type RouteLocationRaw } from 'vue-router'

/** Navigation styled like BaseButton. Navigation stays a real link (middle-click, a11y). */
withDefaults(defineProps<{ to: RouteLocationRaw; variant?: 'primary' | 'secondary' | 'ghost' }>(), {
  variant: 'secondary',
})
const variants = {
  primary: 'bg-primary text-ink hover:bg-primary-hover border-transparent',
  secondary: 'bg-raised text-ink hover:bg-line border-line',
  ghost: 'bg-transparent text-ink hover:bg-raised border-transparent',
}
</script>

<template>
  <RouterLink
    :to="to"
    class="inline-flex min-h-touch items-center justify-center gap-2 rounded-control border px-4 py-2 text-base font-medium no-underline transition-colors"
    :class="variants[variant]"
  >
    <slot />
  </RouterLink>
</template>
