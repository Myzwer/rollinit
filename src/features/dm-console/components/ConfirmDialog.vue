<script setup lang="ts">
import BaseButton from '@/lib/ui/BaseButton.vue'
import BaseDialog from '@/lib/ui/BaseDialog.vue'

/** Confirmation for destructive or irreversible overrides only (never routine combat clicks). */
withDefaults(
  defineProps<{
    title: string
    description: string
    confirmLabel: string
    danger?: boolean
    busy?: boolean
    disabledReason?: string
  }>(),
  { danger: true, busy: false, disabledReason: undefined },
)
const open = defineModel<boolean>('open', { required: true })
const emit = defineEmits<{ confirm: [] }>()
</script>

<template>
  <BaseDialog v-model:open="open" :title="title" :description="description">
    <slot />
    <template #actions>
      <BaseButton @click="open = false">Cancel</BaseButton>
      <BaseButton
        :variant="danger ? 'danger' : 'primary'"
        :loading="busy"
        :disabled="disabledReason !== undefined"
        :disabled-reason="disabledReason"
        data-testid="confirm-action"
        @click="emit('confirm')"
      >
        {{ confirmLabel }}
      </BaseButton>
    </template>
  </BaseDialog>
</template>
