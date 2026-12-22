import { isSlotActive, nextActiveSlot, sortSlots } from '@/domain/order'
import type { DmSnapshot } from '@/schemas/contracts'
import type {
  CreatureInstance,
  InitiativeSlot,
  LiveParticipant,
  LiveStateV1,
} from '@/schemas/live-state'
import { healthOf, type HealthSummary } from './health'

/**
 * Initiative sidebar view model. Pure derivation from the DM snapshot: no mechanics are
 * computed here beyond display (current/next come from the authoritative turn + shared order
 * helpers, never from a client-side engine).
 */

export interface MemberView {
  creature: CreatureInstance
  definitionName: string
  health: HealthSummary
  nickname: string | null
  hidden: boolean
  concentrating: boolean
}

export interface EntryView {
  slot: InitiativeSlot
  kind: 'participant' | 'creatures'
  label: string
  participant: LiveParticipant | null
  members: MemberView[]
  isGroup: boolean
  isCurrent: boolean
  isNext: boolean
  /** False when every member is confirmed defeated: the slot is skipped in traversal. */
  canAct: boolean
  allHidden: boolean
  anyHidden: boolean
  seatClaimed: boolean | null
  allegiance: 'enemy' | 'ally' | 'pc'
}

export interface InitiativeView {
  entries: EntryView[]
  currentSlotId: string | null
  nextSlotId: string | null
  /** The current turn has ended and a between-turn opportunity (interlude) is open. */
  betweenTurns: boolean
}

export function latestNickname(snapshot: DmSnapshot, publicId: string): string | null {
  const events = snapshot.collab?.nicknameEvents ?? []
  let latest: { nickname: string; createdAt: string } | null = null
  for (const e of events) {
    if (e.creaturePublicId !== publicId) continue
    if (!latest || e.createdAt > latest.createdAt) latest = e
  }
  return latest?.nickname ?? null
}

export function definitionName(state: LiveStateV1, creature: CreatureInstance): string {
  return state.definitions[creature.definitionKey]?.name ?? 'Unknown definition'
}

function memberView(snapshot: DmSnapshot, creature: CreatureInstance): MemberView {
  const state = snapshot.state
  return {
    creature,
    definitionName: definitionName(state, creature),
    health: healthOf(creature),
    nickname: latestNickname(snapshot, creature.publicId),
    hidden: creature.visibility === 'hidden',
    concentrating: creature.concentration !== null,
  }
}

function groupLabel(members: MemberView[]): string {
  if (members.length === 1) return members[0]!.creature.dmLabel
  const names = new Set(members.map((m) => m.definitionName))
  return names.size === 1
    ? `${members[0]!.definitionName} ×${members.length}`
    : `Group of ${members.length}`
}

/** Slots in display order: sorted preview in the lobby, authoritative order once combat begins. */
export function orderedSlots(state: LiveStateV1): InitiativeSlot[] {
  return state.status === 'lobby' ? sortSlots(state.slots) : state.slots
}

export function buildInitiative(snapshot: DmSnapshot): InitiativeView {
  const state = snapshot.state
  const turn = state.turn
  const live = state.status === 'active' || state.status === 'paused'
  const currentSlotId = live && turn ? turn.slotId : null
  const next = currentSlotId ? nextActiveSlot(state, currentSlotId) : null
  const byId = new Map(state.creatures.map((c) => [c.id, c]))
  const seatById = new Map(snapshot.seats.map((s) => [s.participantId, s.claimed]))

  const entries = orderedSlots(state).map((slot): EntryView => {
    if (slot.kind === 'participant') {
      const participant = state.participants.find((p) => p.id === slot.participantId) ?? null
      return {
        slot,
        kind: 'participant',
        label: participant?.displayName ?? 'Unknown participant',
        participant,
        members: [],
        isGroup: false,
        isCurrent: slot.id === currentSlotId,
        isNext: next?.id === slot.id,
        canAct: true,
        allHidden: false,
        anyHidden: false,
        seatClaimed: participant ? (seatById.get(participant.id) ?? false) : null,
        allegiance: 'pc',
      }
    }
    const members = slot.creatureIds
      .map((id) => byId.get(id))
      .filter((c): c is CreatureInstance => c !== undefined)
      .map((c) => memberView(snapshot, c))
    return {
      slot,
      kind: 'creatures',
      label: groupLabel(members),
      participant: null,
      members,
      isGroup: members.length > 1,
      isCurrent: slot.id === currentSlotId,
      isNext: next?.id === slot.id,
      canAct: isSlotActive(state, slot),
      allHidden: members.length > 0 && members.every((m) => m.hidden),
      anyHidden: members.some((m) => m.hidden),
      seatClaimed: null,
      allegiance: members.every((m) => m.creature.allegiance === 'ally') ? 'ally' : 'enemy',
    }
  })

  return {
    entries,
    currentSlotId,
    nextSlotId: next?.id ?? null,
    betweenTurns: Boolean(live && turn && turn.endedAt !== null && state.interlude !== null),
  }
}

/** Creature ids in sidebar order (used for keyboard next/previous inspection). */
export function creatureOrder(view: InitiativeView): string[] {
  return view.entries.flatMap((e) => e.members.map((m) => m.creature.id))
}

// ---- Lobby readiness --------------------------------------------------------------------------

export interface LobbyReadiness {
  missing: EntryView[]
  /** Groups of entries sharing the same initiative total (resolved by tiebreak order). */
  ties: EntryView[][]
  submittedPlayers: number
  totalPlayers: number
  ready: boolean
}

export function lobbyReadiness(view: InitiativeView): LobbyReadiness {
  const missing = view.entries.filter((e) => e.slot.initiative === null)
  const byValue = new Map<number, EntryView[]>()
  for (const e of view.entries) {
    if (e.slot.initiative === null) continue
    byValue.set(e.slot.initiative, [...(byValue.get(e.slot.initiative) ?? []), e])
  }
  const ties = [...byValue.values()].filter((g) => g.length > 1)
  const players = view.entries.filter((e) => e.kind === 'participant')
  return {
    missing,
    ties,
    submittedPlayers: players.filter((e) => e.slot.initiative !== null).length,
    totalPlayers: players.length,
    ready: missing.length === 0 && view.entries.length > 0,
  }
}
