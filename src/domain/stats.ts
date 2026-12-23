import type { DamageEntry } from '../schemas/damage.js'
import type { LiveStateV1 } from '../schemas/live-state.js'

/**
 * Derived encounter statistics for the DM (private: includes hidden creatures and true labels).
 * Computed from the ledger on demand; nothing here is stored. The player recap is built
 * separately by the projection allowlist.
 */

export interface ParticipantStats {
  participantId: string
  hits: number
  totalDamage: number
  largestHit: number
}

export interface CreatureStats {
  creatureId: string
  damageTaken: number
  overkill: number
  defeated: boolean
}

export interface EncounterStats {
  rounds: number
  turns: number
  activeSeconds: number | null
  resolvedHits: number
  pendingHits: number
  voidedOrRejected: number
  participants: ParticipantStats[]
  creatures: CreatureStats[]
  enemiesDefeated: number
  alliesDefeated: number
}

const isDamage = (e: LiveStateV1['ledger'][number]): e is DamageEntry => e.kind === 'damage'

export function encounterStats(state: LiveStateV1): EncounterStats {
  const damage = state.ledger.filter(isDamage)
  const resolved = damage.filter((e) => e.status === 'resolved')
  const total = (e: DamageEntry) => e.effective?.total ?? 0

  const participants = state.participants.map((p) => {
    const hits = resolved.filter(
      (e) => e.source.kind === 'player' && e.source.participantId === p.id,
    )
    return {
      participantId: p.id,
      hits: hits.length,
      totalDamage: hits.reduce((n, e) => n + total(e), 0),
      largestHit: hits.reduce((m, e) => Math.max(m, total(e)), 0),
    }
  })

  const creatures = state.creatures.map((c) => {
    const taken = resolved.filter((e) => e.targetId === c.id)
    return {
      creatureId: c.id,
      damageTaken: taken.reduce((n, e) => n + total(e), 0),
      overkill: taken.reduce((n, e) => n + (e.applied?.overkill ?? 0), 0),
      defeated: c.defeat === 'confirmed',
    }
  })

  const started = state.startedAt ? Date.parse(state.startedAt) : NaN
  const ended = state.completedAt ? Date.parse(state.completedAt) : NaN

  return {
    rounds: state.round,
    turns: state.nextTurnSeq - 1,
    activeSeconds:
      Number.isFinite(started) && Number.isFinite(ended)
        ? Math.max(0, Math.round((ended - started) / 1000))
        : null,
    resolvedHits: resolved.length,
    pendingHits: damage.filter((e) => e.status === 'pending').length,
    voidedOrRejected: damage.filter((e) => e.status === 'voided' || e.status === 'rejected').length,
    participants,
    creatures,
    enemiesDefeated: state.creatures.filter(
      (c) => c.allegiance === 'enemy' && c.defeat === 'confirmed',
    ).length,
    alliesDefeated: state.creatures.filter(
      (c) => c.allegiance === 'ally' && c.defeat === 'confirmed',
    ).length,
  }
}
