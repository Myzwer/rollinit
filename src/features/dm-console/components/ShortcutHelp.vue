<script setup lang="ts">
import BaseDialog from '@/lib/ui/BaseDialog.vue'
import type { Shortcut } from '@/lib/shortcuts/useShortcuts'

defineProps<{ shortcuts: readonly Shortcut[] }>()
const open = defineModel<boolean>('open', { required: true })
</script>

<template>
  <BaseDialog
    v-model:open="open"
    title="Keyboard shortcuts"
    description="Ignored while typing in a field or while a dialog is open."
  >
    <dl class="grid grid-cols-[max-content_minmax(0,1fr)] gap-x-4 gap-y-1.5">
      <template v-for="s in shortcuts" :key="s.id">
        <dt>
          <kbd class="tabular rounded-control border border-line bg-surface px-2 py-0.5 uppercase">
            {{ s.key }}
          </kbd>
        </dt>
        <dd>{{ s.description }}</dd>
      </template>
    </dl>
    <p class="mt-3 text-sm text-muted">
      Stream Deck: assign a built-in Hotkey action to any key above. It works while this console
      window is focused and goes through the same checks as the buttons.
    </p>
  </BaseDialog>
</template>
