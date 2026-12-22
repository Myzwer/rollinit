import { defineStore } from 'pinia'
import { computed, ref } from 'vue'
import type { ConnectionStatus } from '@/schemas/contracts'

const MESSAGES: Record<ConnectionStatus, string> = {
  connecting: 'Connecting…',
  live: 'Live',
  reconnecting: 'Reconnecting. What you see may be out of date, and changes are paused.',
  offline: 'You are offline. Changes are paused until the connection returns.',
  backend_unavailable: 'The service is not responding. Ask the DM to check the backend.',
}

/**
 * Connection state is purely informational plus a write gate: there is NO offline queue. While
 * not `live`, mechanical commands must not be sent (the UI disables them and says why).
 */
export const useConnectionStore = defineStore('connection', () => {
  const status = ref<ConnectionStatus>('connecting')
  const writesAllowed = computed(() => status.value === 'live')
  const message = computed(() => MESSAGES[status.value])
  function set(next: ConnectionStatus) {
    status.value = next
  }
  return { status, writesAllowed, message, set }
})
