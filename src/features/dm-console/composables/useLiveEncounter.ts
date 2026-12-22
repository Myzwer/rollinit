import { computed, onBeforeUnmount, onMounted, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { useSnapshotStore } from '@/lib/stores/snapshot'
import type { DmSnapshot } from '@/schemas/contracts'
import { useDmConsoleStore } from '../store'

/**
 * Connects a DM route to the shared snapshot store (initial load, realtime signals, wake/focus
 * refetch) and keeps the lobby and console routes consistent with the authoritative status.
 */
export function useLiveEncounter(surface: 'lobby' | 'console') {
  const route = useRoute()
  const router = useRouter()
  const snapshots = useSnapshotStore()
  const store = useDmConsoleStore()

  const encounterId = computed(() => String(route.params.id ?? ''))
  const dm = computed<DmSnapshot | null>(() =>
    snapshots.snapshot?.role === 'dm' ? snapshots.snapshot : null,
  )
  const wrongRole = computed(() => snapshots.snapshot !== null && dm.value === null)

  async function connect() {
    if (import.meta.env.DEV && route.query.fixture !== undefined) {
      const { installFixturePreview } = await import('../dev/preview')
      installFixturePreview(route.query.fixture)
    }
    store.reset()
    await snapshots.connect(encounterId.value)
  }

  const wake = () => {
    if (document.visibilityState === 'visible') snapshots.onWake()
  }
  const focus = () => snapshots.onWake()

  onMounted(() => {
    void connect()
    document.addEventListener('visibilitychange', wake)
    window.addEventListener('focus', focus)
  })
  onBeforeUnmount(() => {
    document.removeEventListener('visibilitychange', wake)
    window.removeEventListener('focus', focus)
    snapshots.disconnect()
  })
  watch(encounterId, (next, prev) => {
    if (next && next !== prev) void connect()
  })

  watch(
    () => dm.value?.state,
    (state) => {
      if (!state) return
      store.sync(state)
      const target =
        surface === 'console' && state.status === 'lobby'
          ? 'live-lobby'
          : surface === 'lobby' && state.status !== 'lobby'
            ? 'live-console'
            : null
      if (target) void router.replace({ name: target, params: route.params, query: route.query })
    },
    { immediate: true },
  )

  return { encounterId, dm, wrongRole, snapshots }
}
