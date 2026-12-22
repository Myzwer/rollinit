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

/** Off-canvas panel (navigation, overrides, narrow-screen sheets). Same a11y guarantees as the dialog. */
withDefaults(defineProps<{ title: string; description?: string; side?: 'left' | 'right' }>(), {
  description: undefined,
  side: 'left',
})
const open = defineModel<boolean>('open', { required: true })
</script>

<template>
  <DialogRoot v-model:open="open">
    <DialogPortal>
      <DialogOverlay class="fixed inset-0 z-40 bg-canvas/80" />
      <DialogContent
        class="fixed inset-y-0 z-50 grid w-[min(88vw,22rem)] grid-rows-[auto_minmax(0,1fr)] gap-3 border-line bg-surface p-4"
        :class="side === 'left' ? 'left-0 border-r' : 'right-0 border-l'"
      >
        <header class="flex items-start justify-between gap-3">
          <div class="grid gap-1">
            <DialogTitle class="text-xl">{{ title }}</DialogTitle>
            <DialogDescription v-if="description" class="text-sm text-muted">
              {{ description }}
            </DialogDescription>
          </div>
          <DialogClose
            class="inline-flex size-touch items-center justify-center rounded-control text-muted hover:bg-raised hover:text-ink"
            aria-label="Close menu"
          >
            <X class="size-5" aria-hidden="true" />
          </DialogClose>
        </header>
        <div class="overflow-y-auto"><slot /></div>
      </DialogContent>
    </DialogPortal>
  </DialogRoot>
</template>
