import type { LiveStateV1, CreatureInstance, InitiativeSlot } from '../schemas/live-state.js'
import type { DamageEntry } from '../schemas/damage.js'
import {
  PublicProjectionV1,
  SeatProjectionV1,
  type PublicCreature,
  type PublicOrderEntry,
  type PublicRecap,
  type PublicTurn,
} from '../schemas/projection.js'
import { isSlotActive, nextActiveSlot } from './order.js'

/**
 * Reference ALLOWLIST projector: private live state -> player-visible documents.
 *
 * Phase 0 reference implementation (it proves the projection contract has no gaps and gives the
 * fixtures a single source). The Phase 1 engine owns and may extend it, but the rules stay:
 *  - build every output field explicitly (never spread/copy private objects);
 *  - hidden creatures never appear: no ids, counts, order entries, labels or damage;
 *  - no HP, max HP, definitions, ledger, prompts, resources or true names;
 *  - the output is re-validated against strict schemas before it can be committed.
 */

const RECAP_TITLE = 'YOU WON!!!!! …again…'

export interface ProjectionExtras {
  /** Total nickname change events (collab table). Null when unavailable: the stat is omitted. */
  nameChangeCount?: number | null
}

const visibleCreatures = (state: LiveStateV1): CreatureInstance[] =>
  state.creatures.filter((c) => c.visibility === 'visible')

const resolvedDamage = (state: LiveStateV1): DamageEntry[] =>
  state.ledger.filter((e): e is DamageEntry => e.kind === 'damage' && e.status === 'resolved')

function confirmedDamageFor(state: LiveStateV1, creatureId: string): number {
  return resolvedDamage(state)
    .filter((e) => e.targetId === creatureId)
    .reduce((sum, e) => sum + (e.effective?.total ?? 0), 0)
}

function orderMode(state: LiveStateV1): PublicProjectionV1['orderMode'] {
  if (state.status === 'lobby') return 'hidden'
  return state.round >= 2 ? 'full' : 'progressive'
}

function publicEntry(state: LiveStateV1, slot: InitiativeSlot): PublicOrderEntry | null {
  if (slot.initiative === null) return null
  if (slot.kind === 'participant') {
    if (!slot.participantId) return null
    return {
      kind: 'participant',
      entryId: slot.id,
      participantId: slot.participantId,
      initiative: slot.initiative,
    }
  }
  const ids = slot.creatureIds
    .map((id) => state.creatures.find((c) => c.id === id))
    .filter((c): c is CreatureInstance => c !== undefined && c.visibility === 'visible')
    .map((c) => c.publicId)
  if (ids.length === 0) return null // all hidden: no entry, no gap marker
  return {
    kind: 'creatures',
    entryId: slot.id,
    creaturePublicIds: ids,
    initiative: slot.initiative,
  }
}

function publicTurn(state: LiveStateV1): PublicTurn | null {
  const t = state.turn
  if (!t || state.status === 'lobby') return null
  const slot = state.slots.find((s) => s.id === t.slotId)
  if (!slot) return null
  let current: PublicTurn['current']
  if (slot.kind === 'participant' && slot.participantId) {
    current = { kind: 'participant', participantId: slot.participantId }
  } else {
    const ids = slot.creatureIds
      .map((id) => state.creatures.find((c) => c.id === id))
      .filter((c): c is CreatureInstance => c !== undefined && c.visibility === 'visible')
      .map((c) => c.publicId)
    current =
      ids.length > 0 ? { kind: 'creatures', creaturePublicIds: ids } : { kind: 'unrevealed' }
  }
  return {
    occurrenceId: t.occurrenceId,
    round: t.round,
    startedAt: t.startedAt,
    pausedAt: t.pausedAt,
    accumulatedPauseMs: t.accumulatedPauseMs,
    endedAt: t.endedAt,
    current,
    // An opportunity that only hidden creatures can use must not hint that they exist.
    betweenTurns:
      state.interlude !== null &&
      state.interlude.eligibleCreatureIds.some(
        (id) => state.creatures.find((c) => c.id === id)?.visibility === 'visible',
      ),
  }
}

function buildRecap(state: LiveStateV1, extras: ProjectionExtras): PublicRecap | null {
  if (state.status !== 'completed' || !state.features.recap) return null
  const hits = resolvedDamage(state).filter((e) => e.source.kind === 'player')
  const perPlayer = new Map<string, number>()
  const largest = new Map<string, number>()
  for (const hit of hits) {
    if (hit.source.kind !== 'player') continue
    const amount = hit.effective?.total ?? 0
    perPlayer.set(hit.source.participantId, (perPlayer.get(hit.source.participantId) ?? 0) + amount)
    largest.set(
      hit.source.participantId,
      Math.max(largest.get(hit.source.participantId) ?? 0, amount),
    )
  }
  const top = (m: Map<string, number>) => {
    if (m.size === 0) return null
    const max = Math.max(...m.values())
    if (max <= 0) return null
    return {
      participantIds: [...m.entries()].filter(([, v]) => v === max).map(([k]) => k),
      amount: max,
    }
  }
  const started = state.startedAt ? Date.parse(state.startedAt) : NaN
  const ended = state.completedAt ? Date.parse(state.completedAt) : NaN
  const award = state.award && state.features.makeYourMark ? state.award : null
  const awardCreature = award?.creatureId
    ? state.creatures.find((c) => c.id === award.creatureId && c.visibility === 'visible')
    : undefined
  return {
    title: RECAP_TITLE,
    rounds: Math.max(1, state.round),
    durationSeconds:
      Number.isFinite(started) && Number.isFinite(ended)
        ? Math.max(0, Math.round((ended - started) / 1000))
        : null,
    totalPartyDamage: [...perPlayer.values()].reduce((a, b) => a + b, 0),
    mostDamage: top(perPlayer),
    largestHit: top(largest),
    nameChanges: extras.nameChangeCount ?? null,
    enemiesDefeated: state.creatures.filter(
      (c) => c.allegiance === 'enemy' && c.visibility === 'visible' && c.defeat === 'confirmed',
    ).length,
    mark: award
      ? {
          participantId: award.participantId,
          ...(awardCreature ? { creaturePublicId: awardCreature.publicId } : {}),
        }
      : null,
  }
}

export function buildPublicProjection(
  state: LiveStateV1,
  version: number,
  extras: ProjectionExtras = {},
): PublicProjectionV1 {
  const mode = orderMode(state)
  const order: PublicOrderEntry[] = []
  if (mode !== 'hidden') {
    for (const slot of state.slots) {
      if (mode === 'progressive' && !slot.revealed) continue
      const entry = publicEntry(state, slot)
      if (entry) order.push(entry)
    }
  }

  const creatures: PublicCreature[] =
    state.status === 'lobby'
      ? []
      : visibleCreatures(state).map((c) => ({
          publicId: c.publicId,
          label: c.publicLabel,
          allegiance: c.allegiance,
          confirmedDamage: confirmedDamageFor(state, c.id),
          defeated: c.defeat === 'confirmed',
          targetable:
            c.defeat !== 'confirmed' && (state.status === 'active' || state.status === 'paused'),
        }))

  const live =
    state.status === 'active' || state.status === 'paused' || state.status === 'completed'
  const projection: PublicProjectionV1 = {
    schemaVersion: 1,
    audience: 'public',
    encounterId: state.encounterId,
    version,
    status: state.status,
    name: state.name,
    round: state.round,
    orderMode: mode,
    order,
    turn: publicTurn(state),
    participants: state.participants.map((p) => ({
      id: p.id,
      displayName: p.displayName,
      kind: p.kind,
    })),
    creatures,
    features: {
      collaborationUnlocked:
        state.features.collaboration && live && state.collaborationUnlockedAt !== null,
      suggestionsEnabled: state.features.suggestions,
      recapEnabled: state.features.recap,
      playerTimer: state.features.playerTimer,
    },
    recap: buildRecap(state, extras),
  }
  // Re-validate against the strict allowlist schema: an unexpected key fails loudly.
  return PublicProjectionV1.parse(projection)
}

export function buildSeatProjections(state: LiveStateV1, version: number): SeatProjectionV1[] {
  const turnSlot = state.turn ? state.slots.find((s) => s.id === state.turn?.slotId) : undefined
  const live = state.status === 'active'
  const onDeckSlot = live && turnSlot ? nextActiveSlot(state, turnSlot.id) : null

  return state.participants.map((p) => {
    const slot = state.slots.find((s) => s.kind === 'participant' && s.participantId === p.id)
    const isActive = Boolean(
      slot && state.turn && state.turn.slotId === slot.id && state.turn.endedAt === null && live,
    )
    const submissions = state.ledger
      .filter(
        (e): e is DamageEntry =>
          e.kind === 'damage' && e.source.kind === 'player' && e.source.participantId === p.id,
      )
      .filter((e) => e.status !== 'voided')
      .sort((a, b) => b.seq - a.seq)
      .slice(0, 20)
      .flatMap((e) => {
        const target = state.creatures.find((c) => c.id === e.targetId)
        if (!target || target.visibility !== 'visible') return []
        return [
          {
            commandId: e.commandId,
            targetPublicId: target.publicId,
            status: (e.status === 'pending'
              ? 'pending'
              : e.status === 'rejected'
                ? 'rejected'
                : 'confirmed') as 'pending' | 'rejected' | 'confirmed',
            at: e.at,
          },
        ]
      })
    return SeatProjectionV1.parse({
      schemaVersion: 1,
      audience: 'seat',
      encounterId: state.encounterId,
      participantId: p.id,
      version,
      initiative: { submitted: slot?.initiative != null, value: slot?.initiative ?? null },
      isActive,
      isOnDeck: Boolean(slot && onDeckSlot && onDeckSlot.id === slot.id),
      canEndTurn: isActive && state.interlude === null,
      submissions,
    })
  })
}

/** Convenience: both audiences for one committed version. */
export function buildProjections(
  state: LiveStateV1,
  version: number,
  extras: ProjectionExtras = {},
) {
  return {
    public: buildPublicProjection(state, version, extras),
    seats: buildSeatProjections(state, version),
  }
}

export { isSlotActive }
