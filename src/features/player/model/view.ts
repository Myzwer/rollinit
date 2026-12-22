import type { NicknameEventV1, SuggestionV1 } from '@/schemas/collab'
import type { PlayerSnapshot } from '@/schemas/contracts'
import type {
  PublicCreature,
  PublicProjectionV1,
  PublicRecap,
  PublicTurn,
  SeatProjectionV1,
} from '@/schemas/projection'

/**
 * Pure view models for the player companion. Inputs are ONLY the allowlisted player snapshot
 * (public projection, own seat projection, collaboration rows). Nothing here infers hidden
 * information: on-deck comes from the seat document, order comes only from revealed entries,
 * and creature damage is the projected cumulative total.
 */

export type Projection = PublicProjectionV1
export type Seat = SeatProjectionV1

// ---- Names -----------------------------------------------------------------------------------

export function participantName(pub: Projection, participantId: string): string {
  return pub.participants.find((p) => p.id === participantId)?.displayName ?? 'Unknown player'
}

/** Latest nickname event per creature public id (history is append-only). */
export function currentNicknames(events: readonly NicknameEventV1[]): Map<string, NicknameEventV1> {
  const out = new Map<string, NicknameEventV1>()
  for (const e of events) {
    const prior = out.get(e.creaturePublicId)
    if (!prior || Date.parse(e.createdAt) >= Date.parse(prior.createdAt)) {
      out.set(e.creaturePublicId, e)
    }
  }
  return out
}

/** Newest first. */
export function nicknameHistory(
  events: readonly NicknameEventV1[],
  creaturePublicId: string,
): NicknameEventV1[] {
  return events
    .filter((e) => e.creaturePublicId === creaturePublicId)
    .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt))
}

export interface CreatureView {
  publicId: string
  label: string
  nickname: string | null
  /** What players call it: the shared nickname, else the public label. */
  name: string
  allegiance: PublicCreature['allegiance']
  confirmedDamage: number
  defeated: boolean
  targetable: boolean
}

export function creatureViews(snapshot: PlayerSnapshot): CreatureView[] {
  const nicknames = currentNicknames(snapshot.collab.nicknameEvents)
  return snapshot.public.creatures.map((c) => {
    const nickname = nicknames.get(c.publicId)?.nickname ?? null
    return {
      publicId: c.publicId,
      label: c.label,
      nickname,
      name: nickname ?? c.label,
      allegiance: c.allegiance,
      confirmedDamage: c.confirmedDamage,
      defeated: c.defeated,
      targetable: c.targetable,
    }
  })
}

// ---- Initiative --------------------------------------------------------------------------------

export interface InitiativeRow {
  entryId: string
  initiative: number
  kind: 'participant' | 'creatures'
  /** Participant row: own seat. */
  isMe: boolean
  isCurrent: boolean
  participantId?: string
  title: string
  creatures: CreatureView[]
}

const sameIds = (a: readonly string[], b: readonly string[]) =>
  a.length === b.length && a.every((id) => b.includes(id))

/** True when this order entry is the one currently acting. */
export function isCurrentEntry(
  entry: Projection['order'][number],
  turn: PublicTurn | null,
): boolean {
  if (!turn) return false
  if (entry.kind === 'participant') {
    return turn.current.kind === 'participant' && turn.current.participantId === entry.participantId
  }
  return (
    turn.current.kind === 'creatures' &&
    sameIds(turn.current.creaturePublicIds, entry.creaturePublicIds)
  )
}

/**
 * Rows exactly as projected. In round 1 (`progressive`) the server only lists entries that have
 * already been revealed; we never add placeholders, counts or gaps for anything else.
 */
export function initiativeRows(snapshot: PlayerSnapshot): InitiativeRow[] {
  const pub = snapshot.public
  if (pub.orderMode === 'hidden') return []
  const creatures = new Map(creatureViews(snapshot).map((c) => [c.publicId, c]))
  return pub.order.map((entry) => {
    const isCurrent = isCurrentEntry(entry, pub.turn)
    if (entry.kind === 'participant') {
      return {
        entryId: entry.entryId,
        initiative: entry.initiative,
        kind: 'participant',
        isMe: entry.participantId === snapshot.seat.participantId,
        isCurrent,
        participantId: entry.participantId,
        title: participantName(pub, entry.participantId),
        creatures: [],
      }
    }
    const members = entry.creaturePublicIds
      .map((id) => creatures.get(id))
      .filter((c): c is CreatureView => c !== undefined)
    return {
      entryId: entry.entryId,
      initiative: entry.initiative,
      kind: 'creatures',
      isMe: false,
      isCurrent,
      title: members.map((m) => m.name).join(', ') || 'Combatant',
      creatures: members,
    }
  })
}

/** Visible creatures that are not (yet) part of a revealed initiative entry. */
export function unorderedCreatures(snapshot: PlayerSnapshot): CreatureView[] {
  const ordered = new Set(
    snapshot.public.order.flatMap((e) => (e.kind === 'creatures' ? e.creaturePublicIds : [])),
  )
  return creatureViews(snapshot).filter((c) => !ordered.has(c.publicId))
}

// ---- Turn status -------------------------------------------------------------------------------

export type TurnStatusKind =
  'lobby' | 'mine' | 'on_deck' | 'waiting' | 'between_turns' | 'paused' | 'completed' | 'abandoned'

export interface TurnStatus {
  kind: TurnStatusKind
  /** Who is acting, in plain words (never identifies an unrevealed combatant). */
  actingLabel: string | null
  headline: string
}

export function actingLabel(snapshot: PlayerSnapshot): string | null {
  const turn = snapshot.public.turn
  if (!turn) return null
  const current = turn.current
  if (current.kind === 'participant') {
    return current.participantId === snapshot.seat.participantId
      ? 'You'
      : participantName(snapshot.public, current.participantId)
  }
  if (current.kind === 'unrevealed') return 'An unrevealed combatant'
  const names = new Map(creatureViews(snapshot).map((c) => [c.publicId, c.name]))
  return current.creaturePublicIds.map((id) => names.get(id) ?? 'Combatant').join(', ')
}

export function turnStatus(snapshot: PlayerSnapshot): TurnStatus {
  const { public: pub, seat } = snapshot
  const acting = actingLabel(snapshot)
  switch (pub.status) {
    case 'lobby':
      return { kind: 'lobby', actingLabel: null, headline: 'Waiting for combat to begin' }
    case 'completed':
      return { kind: 'completed', actingLabel: null, headline: 'The encounter is over' }
    case 'abandoned':
      return { kind: 'abandoned', actingLabel: null, headline: 'The DM ended this encounter' }
    case 'paused':
      return { kind: 'paused', actingLabel: acting, headline: 'Paused by the DM' }
  }
  if (pub.turn?.betweenTurns || pub.turn?.endedAt) {
    return { kind: 'between_turns', actingLabel: acting, headline: 'Between turns' }
  }
  if (seat.isActive) return { kind: 'mine', actingLabel: 'You', headline: 'Your turn' }
  if (seat.isOnDeck) {
    return { kind: 'on_deck', actingLabel: acting, headline: "You're on deck" }
  }
  return {
    kind: 'waiting',
    actingLabel: acting,
    headline:
      acting === null ? 'Waiting' : `${acting} ${acting.includes(',') ? 'are' : 'is'} acting`,
  }
}

// ---- Timer -------------------------------------------------------------------------------------

/**
 * Elapsed time of a turn from authoritative timestamps only. It stops at the pause or end
 * instant and excludes accumulated pauses. Never negative (local clock skew is clamped).
 */
export function elapsedMs(turn: PublicTurn, nowMs: number): number {
  const start = Date.parse(turn.startedAt)
  const stop = turn.endedAt
    ? Date.parse(turn.endedAt)
    : turn.pausedAt
      ? Date.parse(turn.pausedAt)
      : nowMs
  if (!Number.isFinite(start) || !Number.isFinite(stop)) return 0
  return Math.max(0, stop - start - turn.accumulatedPauseMs)
}

export function formatElapsed(ms: number): string {
  const total = Math.floor(Math.max(0, ms) / 1000)
  const h = Math.floor(total / 3600)
  const m = Math.floor((total % 3600) / 60)
  const s = total % 60
  const ss = String(s).padStart(2, '0')
  return h > 0 ? `${h}:${String(m).padStart(2, '0')}:${ss}` : `${m}:${ss}`
}

/** The personal timer runs only on the caller's own turn, and only when the DM enabled it. */
export function showPersonalTimer(snapshot: PlayerSnapshot): boolean {
  const pub = snapshot.public
  if (pub.features.playerTimer !== 'elapsed' || !pub.turn) return false
  if (pub.status !== 'active' && pub.status !== 'paused') return false
  return (
    pub.turn.current.kind === 'participant' &&
    pub.turn.current.participantId === snapshot.seat.participantId
  )
}

// ---- Suggestions -------------------------------------------------------------------------------

/** Suggestions to show on the recipient's start-of-turn card (non-blocking, dismissible). */
export function turnStartSuggestions(snapshot: PlayerSnapshot): SuggestionV1[] {
  const { public: pub, seat, collab } = snapshot
  if (!pub.features.suggestionsEnabled || !seat.isActive || pub.status !== 'active') return []
  return collab.suggestions
    .filter(
      (s) =>
        s.recipientParticipantId === seat.participantId &&
        s.targetRound === pub.round &&
        (s.status === 'pending' || s.status === 'delivered'),
    )
    .sort((a, b) => Date.parse(a.updatedAt) - Date.parse(b.updatedAt))
}

/** My still-editable suggestion to a recipient (one per recipient per upcoming turn). */
export function mySuggestionTo(snapshot: PlayerSnapshot, recipientId: string): SuggestionV1 | null {
  const mine = snapshot.collab.suggestions.filter(
    (s) =>
      s.senderParticipantId === snapshot.seat.participantId &&
      s.recipientParticipantId === recipientId &&
      s.status === 'pending' &&
      s.targetRound >= snapshot.public.round,
  )
  mine.sort((a, b) => a.targetRound - b.targetRound)
  return mine[0] ?? null
}

// ---- Recap -------------------------------------------------------------------------------------

export interface RecapStat {
  id: string
  label: string
  value: string
}

const names = (pub: Projection, ids: readonly string[]) =>
  ids.map((id) => participantName(pub, id)).join(' & ')

export function formatDuration(seconds: number): string {
  const m = Math.floor(seconds / 60)
  const s = seconds % 60
  if (m === 0) return `${s}s`
  return s === 0 ? `${m} min` : `${m} min ${s}s`
}

/** Only metrics the server reported; null metrics are omitted entirely. Ties name everyone. */
export function recapStats(pub: Projection, recap: PublicRecap): RecapStat[] {
  const stats: RecapStat[] = [{ id: 'rounds', label: 'Rounds', value: String(recap.rounds) }]
  if (recap.durationSeconds !== null) {
    stats.push({ id: 'duration', label: 'Duration', value: formatDuration(recap.durationSeconds) })
  }
  stats.push({ id: 'total', label: 'Party damage', value: String(recap.totalPartyDamage) })
  if (recap.mostDamage) {
    stats.push({
      id: 'most',
      label: recap.mostDamage.participantIds.length > 1 ? 'Most damage (tie)' : 'Most damage',
      value: `${names(pub, recap.mostDamage.participantIds)} · ${recap.mostDamage.amount}`,
    })
  }
  if (recap.largestHit) {
    stats.push({
      id: 'largest',
      label: recap.largestHit.participantIds.length > 1 ? 'Largest hit (tie)' : 'Largest hit',
      value: `${names(pub, recap.largestHit.participantIds)} · ${recap.largestHit.amount}`,
    })
  }
  if (recap.enemiesDefeated !== null) {
    stats.push({ id: 'defeated', label: 'Enemies defeated', value: String(recap.enemiesDefeated) })
  }
  if (recap.nameChanges !== null) {
    stats.push({ id: 'names', label: 'Name changes', value: String(recap.nameChanges) })
  }
  return stats
}

export function markView(
  snapshot: PlayerSnapshot,
  recap: PublicRecap,
): { player: string; creature: string | null } | null {
  if (!recap.mark) return null
  const creature = recap.mark.creaturePublicId
    ? (creatureViews(snapshot).find((c) => c.publicId === recap.mark?.creaturePublicId)?.name ??
      null)
    : null
  return { player: participantName(snapshot.public, recap.mark.participantId), creature }
}

// ---- Routing -----------------------------------------------------------------------------------

export type PlayerScreen = 'lobby' | 'live' | 'recap'

export function screenFor(status: Projection['status']): PlayerScreen {
  if (status === 'lobby') return 'lobby'
  if (status === 'completed' || status === 'abandoned') return 'recap'
  return 'live'
}

export function formatTime(iso: string): string {
  const d = new Date(iso)
  return Number.isNaN(d.getTime())
    ? ''
    : d.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })
}
