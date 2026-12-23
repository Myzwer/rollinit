import { z } from 'zod'
import {
  Allegiance,
  EncounterStatus,
  IsoTimestamp,
  PublicId,
  SchemaVersion1,
  StableId,
  Uuid,
  Visibility,
  boundedInt,
  mediumText,
  shortText,
} from './common.js'
import { CreatureDefinitionV1 } from './creature.js'
import { LedgerEntry, MAX_LEDGER_ENTRIES } from './damage.js'
import { FeatureToggles } from './features.js'
import { MAX_PROMPTS, Prompt } from './prompts.js'

/**
 * DM live state: the PRIVATE authoritative mechanical document for one encounter run.
 * Stored as bounded JSONB in encounters.state; never sent to players. The player-facing
 * projection (projection.ts) is derived from it by an allowlist function.
 *
 * Single sources of truth (do not duplicate):
 * - Current mechanical state, damage ledger and prompts live HERE.
 * - Command audit/idempotency lives in encounter_command_receipts.
 * - Version lives in encounters.version (the CAS counter). It is not repeated in this document.
 * - Seat <-> auth user mapping lives in encounter_participants (never in state/projection).
 * - Nicknames, intel, journals, notes, suggestions live in their own tables (collab.ts).
 */

// ---- Participants and initiative ---------------------------------------------------------

/** A player-controlled participant: identity and initiative only. No PC sheet data. */
export const LiveParticipant = z.strictObject({
  id: Uuid,
  kind: z.enum(['pc', 'temp_pc']),
  displayName: shortText,
  partyCharacterId: Uuid.optional(),
})
export type LiveParticipant = z.infer<typeof LiveParticipant>

export const InitiativeSource = z.enum(['player', 'dm', 'prepared'])

/**
 * An initiative slot is a turn taker. A participant has one slot; creatures sharing initiative
 * share a slot (grouped) while keeping individual ids/HP/resources; individual creatures each
 * have their own slot. Slots are kept in turn order once combat begins.
 */
export const InitiativeSlot = z.strictObject({
  id: Uuid,
  kind: z.enum(['participant', 'creatures']),
  participantId: Uuid.optional(),
  creatureIds: z.array(Uuid).max(50),
  /** Physical total as entered. Null = not submitted yet (allowed until Begin Combat). */
  initiative: boundedInt(-20, 100).nullable(),
  initiativeSource: InitiativeSource.nullable(),
  /**
   * Tie-break rank for equal totals; lower acts first. Default assignment (documented, DM can
   * override): participants before creatures, then by slot creation order.
   */
  tiebreak: boundedInt(0, 1000),
  /** Whether the slot has been publicly revealed (round-1 progressive reveal). */
  revealed: z.boolean(),
})
export type InitiativeSlot = z.infer<typeof InitiativeSlot>

// ---- Creature instances --------------------------------------------------------------------

export const ResourceState = z.discriminatedUnion('kind', [
  z.strictObject({
    kind: z.literal('counter'),
    current: boundedInt(0, 999),
    max: boundedInt(0, 999),
  }),
  z.strictObject({ kind: z.literal('recharge'), ready: z.boolean() }),
  z.strictObject({ kind: z.literal('unlimited') }),
  z.strictObject({
    kind: z.literal('villain_actions'),
    usedAbilityIds: z.array(StableId).max(6),
    /** Round in which one villain action was last used (per-round limit); null if none yet. */
    lastUsedRound: boundedInt(0, 1000).nullable(),
  }),
])
export type ResourceState = z.infer<typeof ResourceState>

export const AbilityUse = z.strictObject({
  abilityId: StableId,
  round: boundedInt(0, 1000),
  turnOccurrenceId: Uuid.nullable(),
  at: IsoTimestamp,
})

export const CreatureInstance = z.strictObject({
  id: Uuid,
  /** Random public id used in projections/commands from players. Not sequential. */
  publicId: PublicId,
  /** Permanent DM-only label (true name). Immutable during combat. */
  dmLabel: shortText,
  /** Generic label players see by default (e.g. "Skeleton 1"). Reveals nothing. */
  publicLabel: shortText,
  /** Key into LiveState.definitions (immutable snapshot taken when the lobby was created). */
  definitionKey: Uuid,
  allegiance: Allegiance,
  visibility: Visibility,
  slotId: Uuid,
  hp: z.strictObject({
    current: boundedInt(0, 100000),
    max: boundedInt(1, 100000),
    temp: boundedInt(0, 100000),
  }),
  /** none -> flagged (0 HP, awaiting DM) -> confirmed (dimmed, skipped). Restorable. */
  defeat: z.enum(['none', 'flagged', 'confirmed']),
  resources: z.record(StableId, ResourceState),
  abilityUses: z.array(AbilityUse).max(200),
  /**
   * Reaction availability, tracked per creature. Spent when a reaction ability is marked used;
   * refreshed when this creature's own turn starts (each member of a shared initiative entry
   * refreshes individually) or when the DM manually selects its turn.
   */
  reaction: z.strictObject({
    spent: z.boolean(),
    refreshedAt: IsoTimestamp.nullable(),
  }),
  concentration: z
    .strictObject({
      abilityId: StableId.nullable(),
      label: shortText,
      startedRound: boundedInt(0, 1000),
      startedOccurrenceId: Uuid.nullable(),
    })
    .nullable(),
  ongoing: z
    .array(
      z.strictObject({
        id: Uuid,
        abilityId: StableId,
        text: mediumText,
        when: z.enum(['creature_turn_start', 'creature_turn_end', 'round_start']),
        startedRound: boundedInt(0, 1000),
      }),
    )
    .max(10),
  /** Optional creature-specific note copied from prep (not a global encounter note). */
  note: mediumText.optional(),
})
export type CreatureInstance = z.infer<typeof CreatureInstance>

// ---- Turn ----------------------------------------------------------------------------------

/**
 * Every turn start creates a NEW immutable occurrence id. Round/index may repeat after an
 * override or rewind; occurrence ids never do. Advance/end-turn commands bind the expected id.
 */
export const TurnState = z.strictObject({
  occurrenceId: Uuid,
  /** Monotonic counter; (seq) never repeats within an encounter. */
  seq: boundedInt(1, 100000),
  slotId: Uuid,
  round: boundedInt(1, 1000),
  startedAt: IsoTimestamp,
  /** Set while the encounter is paused. Elapsed time excludes paused intervals. */
  pausedAt: IsoTimestamp.nullable(),
  accumulatedPauseMs: boundedInt(0, 1_000_000_000),
  /** Non-null once the turn has ended and we are between turns (interlude window). */
  endedAt: IsoTimestamp.nullable(),
})
export type TurnState = z.infer<typeof TurnState>

/**
 * Between-turn opportunity (legendary actions / villain actions) that must be used or
 * skipped before the next turn begins and its timer starts.
 */
export const Interlude = z.strictObject({
  afterOccurrenceId: Uuid,
  kind: z.enum(['legendary', 'villain']),
  eligibleCreatureIds: z.array(Uuid).min(1).max(50),
})

export const LiveAward = z.strictObject({
  participantId: Uuid,
  creatureId: Uuid.optional(),
  at: IsoTimestamp,
})

// ---- Document ------------------------------------------------------------------------------

export const LiveStateV1Base = z.strictObject({
  schemaVersion: SchemaVersion1,
  encounterId: Uuid,
  name: shortText,
  /** Mirrors encounters.status; the commit RPC asserts equality. */
  status: EncounterStatus,
  features: FeatureToggles,
  round: boundedInt(0, 1000), // 0 until Begin Combat
  turn: TurnState.nullable(),
  interlude: Interlude.nullable(),
  /**
   * Sticky collaboration unlock. Set by the engine when the round first reaches
   * `features.collaborationUnlockRound`; never cleared by round/turn corrections (rewinding to
   * round 1 does not re-lock). The `collaboration` toggle still gates exposure, and hidden
   * creatures stay protected independently (they never appear in projections).
   */
  collaborationUnlockedAt: IsoTimestamp.nullable(),
  /** Monotonic counter for the next turn occurrence seq. */
  nextTurnSeq: boundedInt(1, 100000),
  participants: z.array(LiveParticipant).max(12),
  slots: z.array(InitiativeSlot).max(80),
  creatures: z.array(CreatureInstance).max(80),
  /** Immutable definition snapshots keyed by definitionKey. Library edits never reach here. */
  definitions: z.record(Uuid, CreatureDefinitionV1),
  prompts: z.array(Prompt).max(MAX_PROMPTS),
  ledger: z.array(LedgerEntry).max(MAX_LEDGER_ENTRIES),
  nextLedgerSeq: boundedInt(1, 1_000_001),
  award: LiveAward.nullable(),
  createdAt: IsoTimestamp,
  startedAt: IsoTimestamp.nullable(),
  completedAt: IsoTimestamp.nullable(),
})

/** Referential integrity: ids resolve, slots/creatures agree, numbers are coherent. */
export const LiveStateV1 = LiveStateV1Base.superRefine((s, ctx) => {
  const issue = (path: (string | number)[], message: string) =>
    ctx.addIssue({ code: 'custom', path, message })

  if (s.status === 'lobby' && s.collaborationUnlockedAt !== null) {
    issue(['collaborationUnlockedAt'], 'Collaboration cannot be unlocked in the lobby.')
  }
  if (
    s.status !== 'lobby' &&
    s.round >= s.features.collaborationUnlockRound &&
    s.collaborationUnlockedAt === null
  ) {
    issue(
      ['collaborationUnlockedAt'],
      'Collaboration must be unlocked once the unlock round is reached.',
    )
  }

  const dup = (ids: string[], base: string) => {
    const seen = new Set<string>()
    ids.forEach((id, i) => {
      if (seen.has(id)) issue([base, i, 'id'], `Duplicate id ${id}.`)
      seen.add(id)
    })
  }
  dup(
    s.participants.map((p) => p.id),
    'participants',
  )
  dup(
    s.slots.map((x) => x.id),
    'slots',
  )
  dup(
    s.creatures.map((c) => c.id),
    'creatures',
  )
  dup(
    s.prompts.map((p) => p.id),
    'prompts',
  )
  dup(
    s.ledger.map((l) => l.id),
    'ledger',
  )
  const publicIds = new Set<string>()
  s.creatures.forEach((c, i) => {
    if (publicIds.has(c.publicId)) issue(['creatures', i, 'publicId'], 'Duplicate public id.')
    publicIds.add(c.publicId)
  })

  const slotById = new Map(s.slots.map((x) => [x.id, x]))
  const creatureById = new Map(s.creatures.map((c) => [c.id, c]))
  const participantIds = new Set(s.participants.map((p) => p.id))

  s.slots.forEach((slot, i) => {
    if (slot.kind === 'participant') {
      if (!slot.participantId || !participantIds.has(slot.participantId))
        issue(['slots', i, 'participantId'], 'Participant slot must reference a participant.')
      if (slot.creatureIds.length > 0)
        issue(['slots', i, 'creatureIds'], 'Participant slots hold no creatures.')
    } else {
      if (slot.creatureIds.length === 0)
        issue(['slots', i, 'creatureIds'], 'Creature slots need at least one creature.')
      slot.creatureIds.forEach((cid, k) => {
        const c = creatureById.get(cid)
        if (!c) issue(['slots', i, 'creatureIds', k], `Unknown creature ${cid}.`)
        else if (c.slotId !== slot.id)
          issue(['slots', i, 'creatureIds', k], 'Creature.slotId does not match this slot.')
      })
    }
  })
  s.creatures.forEach((c, i) => {
    const slot = slotById.get(c.slotId)
    if (!slot || !slot.creatureIds.includes(c.id))
      issue(['creatures', i, 'slotId'], 'Creature slot reference is not consistent.')
    if (!s.definitions[c.definitionKey])
      issue(['creatures', i, 'definitionKey'], 'Unknown definition snapshot.')
    if (c.hp.current > c.hp.max) issue(['creatures', i, 'hp', 'current'], 'HP exceeds max.')
    if (c.defeat === 'none' && c.hp.current === 0 && s.status === 'active')
      issue(['creatures', i, 'defeat'], 'A creature at 0 HP must be flagged or confirmed defeated.')
  })
  if (s.turn && !slotById.has(s.turn.slotId)) issue(['turn', 'slotId'], 'Unknown turn slot.')
  if (s.interlude) {
    if (!s.turn || s.turn.endedAt === null || s.turn.occurrenceId !== s.interlude.afterOccurrenceId)
      issue(['interlude'], 'An interlude requires an ended turn with a matching occurrence id.')
    s.interlude.eligibleCreatureIds.forEach((cid, k) => {
      if (!creatureById.has(cid))
        issue(['interlude', 'eligibleCreatureIds', k], 'Unknown creature.')
    })
  }
  if ((s.status === 'active' || s.status === 'paused') && (!s.turn || s.round < 1))
    issue(['turn'], 'Active/paused encounters need a turn and round >= 1.')
  if (s.status === 'lobby' && (s.turn || s.round !== 0))
    issue(['status'], 'Lobby has no turn and round 0.')
  s.prompts.forEach((p, i) => {
    if (p.creatureId && !creatureById.has(p.creatureId))
      issue(['prompts', i, 'creatureId'], 'Unknown creature.')
  })
  const ledgerIds = new Set(s.ledger.map((l) => l.id))
  s.ledger.forEach((l, i) => {
    if ('targetId' in l && !creatureById.has(l.targetId))
      issue(['ledger', i, 'targetId'], 'Unknown creature.')
    if (l.kind === 'void' && !ledgerIds.has(l.voidedEntryId))
      issue(['ledger', i, 'voidedEntryId'], 'Unknown ledger entry.')
    if (l.kind === 'damage' && l.status === 'resolved' && !l.effective)
      issue(['ledger', i, 'effective'], 'Resolved damage needs effective components.')
    if (l.kind === 'damage' && l.status === 'pending' && !l.pendingReason)
      issue(['ledger', i, 'pendingReason'], 'Pending damage needs a reason.')
  })
  if (s.award) {
    if (!participantIds.has(s.award.participantId))
      issue(['award', 'participantId'], 'Unknown participant.')
    if (s.award.creatureId && !creatureById.has(s.award.creatureId))
      issue(['award', 'creatureId'], 'Unknown creature.')
  }
  const maxSeq = s.ledger.reduce((m, l) => Math.max(m, l.seq), 0)
  if (s.nextLedgerSeq <= maxSeq)
    issue(['nextLedgerSeq'], 'nextLedgerSeq must exceed existing seqs.')
})
export type LiveStateV1 = z.infer<typeof LiveStateV1>
