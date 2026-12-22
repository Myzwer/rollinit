<script setup lang="ts">
import { computed, useId } from 'vue'

const props = withDefaults(
  defineProps<{
    label: string
    modelValue: string | number
    type?: 'text' | 'number' | 'search' | 'email' | 'password'
    error?: string
    hint?: string
    disabled?: boolean
    required?: boolean
    inputmode?: 'text' | 'numeric' | 'decimal' | 'search'
    placeholder?: string
  }>(),
  {
    type: 'text',
    error: undefined,
    hint: undefined,
    disabled: false,
    required: false,
    inputmode: undefined,
    placeholder: undefined,
  },
)
const emit = defineEmits<{ 'update:modelValue': [value: string] }>()

const id = useId()
const describedBy = computed(() => {
  const ids: string[] = []
  if (props.hint) ids.push(`${id}-hint`)
  if (props.error) ids.push(`${id}-error`)
  return ids.length ? ids.join(' ') : undefined
})
</script>

<template>
  <div class="grid gap-1">
    <label :for="id" class="text-sm font-medium text-ink">
      {{ label }}<span v-if="required" class="text-muted"> (required)</span>
    </label>
    <input
      :id="id"
      :value="modelValue"
      :type="type"
      :disabled="disabled"
      :required="required"
      :inputmode="inputmode"
      :placeholder="placeholder"
      :aria-invalid="error ? 'true' : undefined"
      :aria-describedby="describedBy"
      class="tabular min-h-touch rounded-control border bg-canvas px-3 py-2 text-base text-ink placeholder:text-muted disabled:opacity-50"
      :class="error ? 'border-critical' : 'border-line'"
      @input="emit('update:modelValue', ($event.target as HTMLInputElement).value)"
    />
    <p v-if="hint" :id="`${id}-hint`" class="text-sm text-muted">{{ hint }}</p>
    <p v-if="error" :id="`${id}-error`" role="alert" class="text-sm text-critical">{{ error }}</p>
  </div>
</template>
