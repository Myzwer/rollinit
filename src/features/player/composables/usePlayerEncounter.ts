import { computed, onBeforeUnmount, onMounted, watch, type Ref } from 'vue'
import { useRouter } from 'vue-router'
import { useSnapshotStore } from '@/lib/stores/snapshot'
import type { PlayerSnapshot } from '@/schemas/contracts'
import { screenFor, type PlayerScreen } from '../model/view'

const ROUTE_FOR: Record<PlayerScreen, string> = {
  lobby: 'play-lobby',
  live: 'play-live',
  recap: 'play-recap',
}

/**
 * Connects the shared snapshot store to one encounter for a player screen: initial load,
 * realtime version signals, refetch on tab wake/focus, and moving between lobby/live/recap when
 * the authoritative status changes. A DM snapshot is never rendered by player views.
 */
export function usePlayerEncounter(encounterId: Ref<string>, screen: PlayerScreen) {
  const store = useSnapshotStore()
  const router = useRouter()

  const snapshot = computed<PlayerSnapshot | null>(() =>
    store.snapshot?.role === 'player' ? store.snapshot : null,
  )
  const wrongRole = computed(() => store.snapshot?.role === 'dm')

  const onVisible = () => {
    if (document.visibilityState === 'visible') store.onWake()
  }
  const onFocus = () => store.onWake()

  onMounted(() => {
    if (store.encounterId !== encounterId.value || !store.snapshot) {
      void store.connect(encounterId.value)
    } else {
      void store.refresh()
    }
    document.addEventListener('visibilitychange', onVisible)
    window.addEventListener('focus', onFocus)
  })
  onBeforeUnmount(() => {
    document.removeEventListener('visibilitychange', onVisible)
    window.removeEventListener('focus', onFocus)
  })

  watch(
    () => snapshot.value?.public.status,
    (status) => {
      if (!status) return
      const target = screenFor(status)
      if (target !== screen) {
        void router.replace({ name: ROUTE_FOR[target], params: { id: encounterId.value } })
      }
    },
    { immediate: true },
  )

  return {
    snapshot,
    wrongRole,
    error: computed(() => store.error),
    loading: computed(() => store.loading && !store.snapshot),
  }
}
