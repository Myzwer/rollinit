<script setup lang="ts">
import BaseButton from '@/lib/ui/BaseButton.vue'
import BaseDialog from '@/lib/ui/BaseDialog.vue'

/** Confirmation for destructive or overwriting actions only; routine actions never ask. */
withDefaults(
  defineProps<{
    title: string
    description?: string
    confirmLabel: string
    danger?: boolean
    loading?: boolean
  }>(),
  { description: undefined, danger: true, loading: false },
)
const open = defineModel<boolean>('open', { required: true })
const emit = defineEmits<{ confirm: [] }>()
</script>

<template>
  <BaseDialog v-model:open="open" :title="title" :description="description">
    <slot />
    <template #actions>
      <BaseButton variant="ghost" @click="open = false">Cancel</BaseButton>
      <BaseButton
        :variant="danger ? 'danger' : 'primary'"
        :loading="loading"
        @click="emit('confirm')"
      >
        {{ confirmLabel }}
      </BaseButton>
    </template>
  </BaseDialog>
</template>
