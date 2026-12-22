import { computed } from 'vue'
import { useAdapters } from '@/lib/adapters/registry'
import { useConnectionStore } from '@/lib/stores/connection'
import { useSnapshotStore } from '@/lib/stores/snapshot'
import type { Command, CommandEnvelope } from '@/schemas/commands'
import { useDmConsoleStore } from '../store'

/**
 * The DM console's only write path: typed intents through `CommandAdapter.submit`. The console
 * never mutates state locally; after a commit it refetches the authoritative snapshot.
 *
 *  - Writes are blocked unless the connection is live (no offline queue).
 *  - A retry of a retryable failure reuses the SAME command id, so the server's idempotency
 *    receipt prevents a double apply.
 *  - Stale turn intents come back as a harmless `stale_noop`.
 */
export function useDmCommands() {
  const store = useDmConsoleStore()
  const snapshot = useSnapshotStore()
  const connection = useConnectionStore()

  const canWrite = computed(() => connection.writesAllowed && snapshot.snapshot?.role === 'dm')
  const blockedReason = computed(() =>
    canWrite.value ? undefined : 'Changes are paused until the connection is live.',
  )

  async function submit(key: string, envelope: CommandEnvelope, label: string): Promise<boolean> {
    if (!canWrite.value) {
      store.notify('error', `${label}: not sent. ${blockedReason.value}`)
      return false
    }
    if (store.busy[key]) return false
    store.busy = { ...store.busy, [key]: true }
    try {
      const res = await useAdapters().commands.submit(envelope)
      if (res.ok) {
        const { status } = res.result
        if (status === 'stale_noop') {
          store.notify('info', `${label}: the turn had already moved on, nothing changed.`)
        } else if (status === 'duplicate') {
          store.notify('info', `${label}: already applied.`)
        } else {
          store.notify('info', `${label}: saved.`)
        }
        void snapshot.refresh()
        return true
      }
      const err = res.error
      const retry = err.retryable ? () => void submit(key, envelope, label) : undefined
      store.notify('error', `${label}: ${err.message}`, retry)
      if (err.recoverable) void snapshot.refresh()
      return false
    } finally {
      const { [key]: _done, ...rest } = store.busy
      store.busy = rest
    }
  }

  /** Send a new command (fresh idempotency key). */
  function run(key: string, command: Command, label: string): Promise<boolean> {
    const encounterId = snapshot.snapshot?.encounterId ?? snapshot.encounterId
    if (!encounterId) return Promise.resolve(false)
    return submit(key, { commandId: crypto.randomUUID(), encounterId, command }, label)
  }

  const isBusy = (key: string) => Boolean(store.busy[key])

  return { run, canWrite, blockedReason, isBusy }
}
