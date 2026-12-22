import { defineStore } from 'pinia'
import { ref } from 'vue'
import type { DamageType } from '@/schemas/common'
import type { DamageComponent } from '@/schemas/damage'
import type { ApiError } from '@/schemas/errors'

/**
 * UI-local player state only (selection, drafts, what this device sent). Server data is never
 * copied here: views read it from the snapshot store. A local damage record only remembers what
 * this device typed so the player can recognise their own hit; its status always defers to the
 * seat projection once the server lists the command.
 */

export type LocalSendState = 'sending' | 'sent' | 'failed'

export interface LocalDamage {
  commandId: string
  encounterId: string
  targetPublicId: string
  components: DamageComponent[]
  sentAt: number
  state: LocalSendState
  error: ApiError | null
}

const MAX_LOCAL = 40

export const usePlayerUiStore = defineStore('player-ui', () => {
  const selectedCreatureId = ref<string | null>(null)
  const lastDamageType = ref<DamageType | null>(null)
  const damageLog = ref<LocalDamage[]>([])
  /** One command id per turn occurrence, so a double-tap or retry can never end two turns. */
  const endTurnIds = new Map<string, string>()

  function select(publicId: string | null) {
    selectedCreatureId.value = publicId
  }

  function recordDamage(entry: Omit<LocalDamage, 'state' | 'error' | 'sentAt'>) {
    damageLog.value = [
      { ...entry, state: 'sending' as const, error: null, sentAt: Date.now() },
      ...damageLog.value,
    ].slice(0, MAX_LOCAL)
  }

  function updateDamage(commandId: string, state: LocalSendState, error: ApiError | null = null) {
    damageLog.value = damageLog.value.map((d) =>
      d.commandId === commandId ? { ...d, state, error } : d,
    )
  }

  function forgetDamage(commandId: string) {
    damageLog.value = damageLog.value.filter((d) => d.commandId !== commandId)
  }

  function endTurnCommandId(occurrenceId: string): string {
    let id = endTurnIds.get(occurrenceId)
    if (!id) {
      id = crypto.randomUUID()
      endTurnIds.set(occurrenceId, id)
    }
    return id
  }

  return {
    selectedCreatureId,
    lastDamageType,
    damageLog,
    select,
    recordDamage,
    updateDamage,
    forgetDamage,
    endTurnCommandId,
  }
})
