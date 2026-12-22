<script setup lang="ts">
import { ref } from 'vue'
import { useConnectionStore } from '@/lib/stores/connection'
import BaseButton from '@/lib/ui/BaseButton.vue'
import type { PlayerSnapshot } from '@/schemas/contracts'
import { sendPlayerCommand } from '../composables/usePlayerCommand'

/**
 * Recipient opt-out. The player snapshot does not carry the caller's current opt-out flag, so
 * this only reflects what was set from this screen.
 */
const props = defineProps<{ snapshot: PlayerSnapshot }>()
const connection = useConnectionStore()
const optedOut = ref<boolean | null>(null)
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
  if (res.ok) optedOut.value = optOut
  else error.value = res.message
}
</script>

<template>
  <div class="grid gap-2">
    <p class="text-sm text-muted">
      Other players can send you a short idea that appears at the start of your turn.
    </p>
    <div class="flex flex-wrap items-center gap-2">
      <BaseButton
        v-if="optedOut !== true"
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
