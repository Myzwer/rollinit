<script setup lang="ts">
import { computed, useId } from 'vue'

/** Labelled multi-line field matching BaseInput (label, hint, inline error). */
const props = withDefaults(
  defineProps<{
    label: string
    modelValue: string
    rows?: number
    hint?: string
    error?: string
    disabled?: boolean
    placeholder?: string
    monospace?: boolean
  }>(),
  {
    rows: 4,
    hint: undefined,
    error: undefined,
    disabled: false,
    placeholder: undefined,
    monospace: false,
  },
)
const emit = defineEmits<{ 'update:modelValue': [value: string] }>()
const id = useId()
const describedBy = computed(
  () =>
    [props.hint ? `${id}-hint` : '', props.error ? `${id}-error` : ''].filter(Boolean).join(' ') ||
    undefined,
)
</script>

<template>
  <div class="grid gap-1">
    <label :for="id" class="text-sm font-medium text-ink">{{ label }}</label>
    <textarea
      :id="id"
      :value="modelValue"
      :rows="rows"
      :disabled="disabled"
      :placeholder="placeholder"
      :aria-invalid="error ? 'true' : undefined"
      :aria-describedby="describedBy"
      spellcheck="false"
      class="min-h-touch w-full rounded-control border bg-canvas px-3 py-2 text-base text-ink placeholder:text-muted disabled:opacity-50"
      :class="[error ? 'border-critical' : 'border-line', monospace ? 'font-mono text-sm' : '']"
      @input="emit('update:modelValue', ($event.target as HTMLTextAreaElement).value)"
    ></textarea>
    <p v-if="hint" :id="`${id}-hint`" class="text-sm text-muted">{{ hint }}</p>
    <p v-if="error" :id="`${id}-error`" role="alert" class="text-sm text-critical">{{ error }}</p>
  </div>
</template>
