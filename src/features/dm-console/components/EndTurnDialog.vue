<script setup lang="ts">
import BaseButton from '@/lib/ui/BaseButton.vue'
import BaseDialog from '@/lib/ui/BaseDialog.vue'
import type { Ability } from '@/schemas/creature'

/** Shown only when a meaningful bonus action would otherwise be forgotten. */
defineProps<{ abilities: Ability[]; creatureLabel: string; busy: boolean }>()
const open = defineModel<boolean>('open', { required: true })
const emit = defineEmits<{ endAnyway: [] }>()
</script>

<template>
  <BaseDialog
    v-model:open="open"
    :title="`${creatureLabel} has an unused bonus action`"
    description="Nothing is enforced; end the turn whenever you are ready."
  >
    <ul class="grid gap-1">
      <li v-for="a in abilities" :key="a.id" class="rounded-control bg-surface px-2 py-1">
        <span class="font-medium">{{ a.name }}</span>
        <span class="text-sm text-muted"> · {{ a.summary }}</span>
      </li>
    </ul>
    <template #actions>
      <BaseButton @click="open = false">Back to turn</BaseButton>
      <BaseButton
        variant="primary"
        :loading="busy"
        data-testid="end-anyway"
        @click="emit('endAnyway')"
      >
        End turn anyway
      </BaseButton>
    </template>
  </BaseDialog>
</template>
