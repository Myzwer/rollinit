<script setup lang="ts">
withDefaults(defineProps<{ as?: string; raised?: boolean }>(), { as: 'section', raised: false })
</script>

<template>
  <component
    :is="as"
    class="rounded-panel border border-line p-4"
    :class="raised ? 'bg-raised' : 'bg-surface'"
  >
    <header v-if="$slots.header" class="mb-3 flex items-center justify-between gap-3">
      <slot name="header" />
    </header>
    <slot />
    <footer v-if="$slots.footer" class="mt-3 flex flex-wrap items-center gap-2">
      <slot name="footer" />
    </footer>
  </component>
</template>
