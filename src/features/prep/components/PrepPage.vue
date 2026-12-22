<script setup lang="ts">
/** Full-width preparation page with a heading row and optional actions. */
withDefaults(defineProps<{ title: string; wide?: boolean }>(), { wide: false })
</script>

<template>
  <div class="grid w-full gap-4" :class="wide ? 'max-w-7xl' : 'max-w-4xl'">
    <header class="flex flex-wrap items-center justify-between gap-3">
      <div class="grid gap-1">
        <slot name="eyebrow" />
        <h1 class="text-2xl">{{ title }}</h1>
      </div>
      <div v-if="$slots.actions" class="flex flex-wrap items-center gap-2">
        <slot name="actions" />
      </div>
    </header>
    <slot />
  </div>
</template>
