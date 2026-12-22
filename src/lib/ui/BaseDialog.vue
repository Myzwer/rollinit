<script setup lang="ts">
import { X } from '@lucide/vue'
import {
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogOverlay,
  DialogPortal,
  DialogRoot,
  DialogTitle,
} from 'reka-ui'

/**
 * Accessible modal (focus trap, Escape, focus return to the trigger are provided by Reka UI).
 * Footer actions stay pinned so they are never clipped on small viewports.
 */
defineProps<{ title: string; description?: string }>()
const open = defineModel<boolean>('open', { required: true })
</script>

<template>
  <DialogRoot v-model:open="open">
    <DialogPortal>
      <DialogOverlay class="fixed inset-0 z-40 bg-canvas/80" />
      <DialogContent
        class="fixed left-1/2 top-1/2 z-50 grid max-h-[90dvh] w-[min(92vw,34rem)] -translate-x-1/2 -translate-y-1/2 grid-rows-[auto_minmax(0,1fr)_auto] gap-3 rounded-panel border border-line bg-raised p-4 shadow-lg"
      >
        <header class="flex items-start justify-between gap-3">
          <div class="grid gap-1">
            <DialogTitle class="text-xl">{{ title }}</DialogTitle>
            <DialogDescription v-if="description" class="text-sm text-muted">
              {{ description }}
            </DialogDescription>
          </div>
          <DialogClose
            class="inline-flex size-touch items-center justify-center rounded-control text-muted hover:bg-line hover:text-ink"
            aria-label="Close"
          >
            <X class="size-5" aria-hidden="true" />
          </DialogClose>
        </header>
        <div class="overflow-y-auto"><slot /></div>
        <footer v-if="$slots.actions" class="flex flex-wrap justify-end gap-2">
          <slot name="actions" />
        </footer>
      </DialogContent>
    </DialogPortal>
  </DialogRoot>
</template>
