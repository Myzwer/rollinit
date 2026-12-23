import {
  CreatureIntelV1,
  JournalEntryV1,
  NicknameEventV1,
  PrivateNoteV1,
  SuggestionV1,
} from '../../src/schemas/collab.js'
import { DmSnapshot, PlayerSnapshot, type EncounterSnapshot } from '../../src/schemas/contracts.js'
import { makeError, type ApiError } from '../../src/schemas/errors.js'
import { PublicProjectionV1, SeatProjectionV1 } from '../../src/schemas/projection.js'
import type { ServiceEncounterStore } from './encounter-store.js'
import { eq, inList, iso, type ServiceDb } from './service-db.js'

/**
 * Authorized snapshot reads. The role is decided from trusted tables only:
 *  - DM (owner + app_owner): private state, seat status and the full collaboration data.
 *  - Player (seat holder): the stored, allowlisted projections (public + their own seat) and
 *    collaboration rows for currently revealed creatures, their own private note, their own
 *    suggestions and opt-out. Never the authoritative state, never another seat's projection.
 * Missing, expired and foreign encounters are indistinguishable (`not_a_member`).
 */

export type SnapshotResult = { ok: true; value: EncounterSnapshot } | { ok: false; error: ApiError }

const notMember = (): SnapshotResult => ({
  ok: false,
  error: makeError('not_a_member', 'You are not part of this encounter.'),
})

type Row = Record<string, unknown>

const nicknameFrom = (r: Row) =>
  NicknameEventV1.safeParse({
    id: r.id,
    encounterId: r.encounter_id,
    creaturePublicId: r.creature_public_id,
    participantId: r.participant_id,
    nickname: r.nickname,
    createdAt: iso(r.created_at),
  })

const journalFrom = (r: Row) =>
  JournalEntryV1.safeParse({
    id: r.id,
    encounterId: r.encounter_id,
    creaturePublicId: r.creature_public_id,
    participantId: r.participant_id,
    text: r.text,
    createdAt: iso(r.created_at),
  })

const intelFrom = (r: Row) =>
  CreatureIntelV1.safeParse({
    ...(r.data && typeof r.data === 'object' ? r.data : {}),
    schemaVersion: 1,
    encounterId: r.encounter_id,
    creaturePublicId: r.creature_public_id,
    rev: Number(r.rev),
    updatedByParticipantId: r.updated_by,
    updatedAt: iso(r.updated_at),
  })

const suggestionFrom = (r: Row) =>
  SuggestionV1.safeParse({
    id: r.id,
    encounterId: r.encounter_id,
    senderParticipantId: r.sender_participant_id,
    recipientParticipantId: r.recipient_participant_id,
    targetRound: Number(r.target_round),
    text: r.text,
    status: r.status,
    updatedAt: iso(r.updated_at),
  })

function valid<T>(results: { success: boolean; data?: T }[]): T[] {
  return results.filter((r) => r.success).map((r) => r.data as T)
}

export class SnapshotService {
  constructor(
    private readonly db: ServiceDb,
    private readonly store: ServiceEncounterStore,
  ) {}

  private async sharedCollab(encounterId: string, publicIds: readonly string[] | null) {
    const scope = (q: Record<string, string>) =>
      publicIds === null ? q : { ...q, creature_public_id: inList(publicIds) }
    if (publicIds !== null && publicIds.length === 0) {
      return { nicknameEvents: [], intel: [], journal: [] }
    }
    const [nick, intel, journal] = await Promise.all([
      this.db.select(
        'creature_nickname_events',
        scope({
          encounter_id: eq(encounterId),
          select: '*',
          order: 'created_at.asc',
          limit: '2000',
        }),
      ),
      this.db.select(
        'encounter_creature_intel',
        scope({ encounter_id: eq(encounterId), select: '*', limit: '200' }),
      ),
      this.db.select(
        'creature_journal_entries',
        scope({
          encounter_id: eq(encounterId),
          select: '*',
          order: 'created_at.asc',
          limit: '2000',
        }),
      ),
    ])
    return {
      nicknameEvents: valid(nick.map(nicknameFrom)),
      intel: valid(intel.map(intelFrom)),
      journal: valid(journal.map(journalFrom)),
    }
  }

  async fetch(userId: string, encounterId: string): Promise<SnapshotResult> {
    const access = await this.store.resolveActor(encounterId, userId)
    if (!access) return notMember()
    if (access.role === 'dm') return this.dm(encounterId)
    if (!access.participantId) return notMember()
    return this.player(encounterId, access.participantId)
  }

  private async dm(encounterId: string): Promise<SnapshotResult> {
    const record = await this.store.load(encounterId)
    if (!record) return notMember()
    const [seats, collab] = await Promise.all([
      this.db.select('encounter_participants', {
        encounter_id: eq(encounterId),
        select: 'id,user_id,suggestions_opt_out',
      }),
      this.sharedCollab(encounterId, null),
    ])
    const order = new Map(record.state.participants.map((p, i) => [p.id, i]))
    const value = DmSnapshot.parse({
      role: 'dm',
      encounterId,
      version: record.version,
      state: record.state,
      seats: seats
        .filter((s) => order.has(String(s.id)))
        .sort((a, b) => order.get(String(a.id))! - order.get(String(b.id))!)
        .map((s) => ({
          participantId: s.id,
          claimed: s.user_id !== null && s.user_id !== undefined,
          suggestionsOptOut: s.suggestions_opt_out === true,
        })),
      collab,
    })
    return { ok: true, value }
  }

  private async player(encounterId: string, participantId: string): Promise<SnapshotResult> {
    const [projections, me] = await Promise.all([
      this.db.select('encounter_projections', {
        encounter_id: eq(encounterId),
        audience: inList(['public', participantId]),
        select: 'audience,version,projection',
      }),
      this.db.select('encounter_participants', {
        id: eq(participantId),
        encounter_id: eq(encounterId),
        select: 'suggestions_opt_out',
      }),
    ])
    const pubRow = projections.find((r) => r.audience === 'public')
    const seatRow = projections.find((r) => r.audience === participantId)
    if (!pubRow || !seatRow || !me[0]) return notMember()
    const pub = PublicProjectionV1.parse(pubRow.projection)
    const seat = SeatProjectionV1.parse(seatRow.projection)

    const [shared, notes, sent, received] = await Promise.all([
      this.sharedCollab(
        encounterId,
        pub.creatures.map((c) => c.publicId),
      ),
      this.db.select('encounter_private_notes', {
        encounter_id: eq(encounterId),
        participant_id: eq(participantId),
        select: 'note,updated_at',
      }),
      this.db.select('encounter_turn_suggestions', {
        encounter_id: eq(encounterId),
        sender_participant_id: eq(participantId),
        select: '*',
        order: 'updated_at.desc',
        limit: '50',
      }),
      // The recipient sees a suggestion once it is delivered at the start of their turn.
      this.db.select('encounter_turn_suggestions', {
        encounter_id: eq(encounterId),
        recipient_participant_id: eq(participantId),
        status: eq('delivered'),
        select: '*',
        order: 'updated_at.desc',
        limit: '50',
      }),
    ])
    const note = notes[0]
    const privateNote = note
      ? PrivateNoteV1.parse({
          encounterId,
          participantId,
          text: note.note,
          updatedAt: iso(note.updated_at),
        })
      : null

    const value = PlayerSnapshot.parse({
      role: 'player',
      encounterId,
      version: pub.version,
      public: pub,
      seat,
      collab: {
        ...shared,
        privateNote,
        suggestions: valid([...sent, ...received].map(suggestionFrom)),
        suggestionsOptOut: me[0].suggestions_opt_out === true,
      },
    })
    return { ok: true, value }
  }
}
