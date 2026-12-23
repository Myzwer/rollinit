import { defineStore } from 'pinia'
import { computed, ref } from 'vue'
import type { ConnectionStatus, EncounterSnapshot, RealtimeSignal } from '@/schemas/contracts'
import type { ApiError } from '@/schemas/errors'
import { useAdapters } from '../adapters/registry'
import { useConnectionStore } from './connection'

/**
 * Owner of the live encounter snapshot on the client (single writer: nothing else mutates it).
 *
 * Rules (contract in docs/CONTRACTS.md):
 *  - Snapshots are applied monotonically: an equal or older version is ignored, so a slow
 *    refetch can never roll the UI back.
 *  - Realtime messages are only SIGNALS. They trigger a refetch; their payload is never data.
 *  - Concurrent triggers coalesce into at most one extra refetch.
 *  - Reconnect, tab wake and focus refetch; missed events are never replayed.
 */
export const useSnapshotStore = defineStore('snapshot', () => {
  const snapshot = ref<EncounterSnapshot | null>(null)
  const error = ref<ApiError | null>(null)
  const loading = ref(false)
  const encounterId = ref<string | null>(null)

  const version = computed(() => snapshot.value?.version ?? 0)

  let inFlight: Promise<void> | null = null
  let again = false
  let unsubscribe: (() => void) | null = null
  let lastStatus: ConnectionStatus = 'connecting'

  /** Apply a snapshot if (and only if) it is newer for the current encounter. */
  function apply(next: EncounterSnapshot): boolean {
    if (encounterId.value !== null && next.encounterId !== encounterId.value) return false
    if (snapshot.value && next.version <= snapshot.value.version) return false
    snapshot.value = next
    return true
  }

  async function refresh(): Promise<void> {
    const id = encounterId.value
    if (!id) return
    if (inFlight) {
      again = true
      return inFlight
    }
    loading.value = true
    inFlight = (async () => {
      do {
        again = false
        const res = await useAdapters().snapshots.fetch(id)
        if (encounterId.value !== id) return // navigated away mid-flight
        if (res.ok) {
          error.value = null
          apply(res.value)
        } else {
          error.value = res.error
        }
      } while (again)
    })().finally(() => {
      inFlight = null
      loading.value = false
    })
    return inFlight
  }

  function handleSignal(signal: RealtimeSignal): void {
    if (signal.encounterId !== encounterId.value) return
    if (signal.scope === 'projection' && signal.version <= version.value) return
    void refresh()
  }

  /** Start tracking an encounter: initial load + realtime + wake/focus refetch. */
  async function connect(id: string): Promise<void> {
    disconnect()
    encounterId.value = id
    snapshot.value = null
    error.value = null
    const connection = useConnectionStore()
    lastStatus = 'connecting'
    unsubscribe = useAdapters().realtime.subscribe(id, {
      onSignal: handleSignal,
      onStatus: (status) => {
        const recovered = status === 'live' && lastStatus !== 'live' && lastStatus !== 'connecting'
        lastStatus = status
        connection.set(status)
        if (recovered) void refresh() // never replay: just fetch the latest authorized snapshot
      },
    })
    await refresh()
  }

  function disconnect(): void {
    unsubscribe?.()
    unsubscribe = null
    encounterId.value = null
    snapshot.value = null
    again = false
    lastStatus = 'connecting'
    useConnectionStore().set('connecting')
  }

  /** Call on `visibilitychange` (visible) / window focus. */
  function onWake(): void {
    void refresh()
  }

  return {
    snapshot,
    error,
    loading,
    encounterId,
    version,
    apply,
    refresh,
    handleSignal,
    connect,
    disconnect,
    onWake,
  }
})
