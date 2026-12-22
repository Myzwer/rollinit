import { useAdapters } from '@/lib/adapters/registry'
import { useConnectionStore } from '@/lib/stores/connection'
import { useSnapshotStore } from '@/lib/stores/snapshot'
import type { Command, CommandResult } from '@/schemas/commands'
import { makeError, type ApiError } from '@/schemas/errors'
import { playerMessage } from '../model/messages'

export type SendOutcome =
  { ok: true; result: CommandResult } | { ok: false; error: ApiError; message: string }

/**
 * The single write helper for player views. Sends a validated intent (never state, actor or
 * time) through the shared CommandAdapter, refuses to send while the connection is not live
 * (no offline queue), and refetches the authorized snapshot afterwards instead of trusting any
 * local guess about the result. Pass an existing `commandId` to retry idempotently.
 */
export async function sendPlayerCommand(
  encounterId: string,
  command: Command,
  commandId: string = crypto.randomUUID(),
): Promise<SendOutcome> {
  const connection = useConnectionStore()
  const snapshots = useSnapshotStore()
  if (!connection.writesAllowed) {
    const error = makeError('unavailable', 'Not connected.')
    return { ok: false, error, message: 'You are not connected. Changes are paused.' }
  }
  let response
  try {
    response = await useAdapters().commands.submit({ commandId, encounterId, command })
  } catch {
    const error = makeError('unavailable', 'Request failed.')
    return { ok: false, error, message: playerMessage(error) }
  }
  void snapshots.refresh()
  if (response.ok) return { ok: true, result: response.result }
  return { ok: false, error: response.error, message: playerMessage(response.error) }
}
