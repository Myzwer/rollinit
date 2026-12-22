<script setup lang="ts">
import { computed, ref } from 'vue'
import { useConnectionStore } from '@/lib/stores/connection'
import BaseButton from '@/lib/ui/BaseButton.vue'
import type { PlayerSnapshot } from '@/schemas/contracts'
import { sendPlayerCommand } from '../composables/usePlayerCommand'

/** Recipient opt-out, read from the caller's own seat in the authoritative snapshot. */
const props = defineProps<{ snapshot: PlayerSnapshot }>()
const connection = useConnectionStore()
const optedOut = computed(() => props.snapshot.collab.suggestionsOptOut)
const saving = ref(false)
const error = ref<string | null>(null)

async function set(optOut: boolean) {
  saving.value = true
  error.value = null
  const res = await sendPlayerCommand(props.snapshot.encounterId, {
    kind: 'suggestions.set_opt_out',
    optOut,
  })
  saving.value = false
  if (!res.ok) error.value = res.message
}
</script>

<template>
  <div class="grid gap-2">
    <p class="text-sm text-muted">
      Other players can send you a short idea that appears at the start of your turn.
    </p>
    <div class="flex flex-wrap items-center gap-2">
      <BaseButton
        v-if="!optedOut"
        variant="ghost"
        :loading="saving"
        :disabled="!connection.writesAllowed"
        @click="set(true)"
      >
        Don't send me suggestions
      </BaseButton>
      <template v-else>
        <span class="text-sm">Suggestions are off for you.</span>
        <BaseButton
          variant="ghost"
          :loading="saving"
          :disabled="!connection.writesAllowed"
          @click="set(false)"
        >
          Turn back on
        </BaseButton>
      </template>
    </div>
    <p v-if="error" role="alert" class="text-sm text-critical">{{ error }}</p>
  </div>
</template>
