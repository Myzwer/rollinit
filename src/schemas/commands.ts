import { z } from 'zod'
import {
  Actor,
  Allegiance,
  DamageType,
  EncounterStatus,
  IsoTimestamp,
  PublicId,
  StableId,
  Uuid,
  Visibility,
  boundedInt,
  shortText,
} from './common'
import type { EncounterStatus as EncounterStatusT, Actor as ActorT } from './common'
import { CreatureIntelPatch, NICKNAME_MAX, NOTE_MAX, SUGGESTION_MAX } from './collab'
import { DamageComponents, MAX_COMPONENT_AMOUNT } from './damage'
import { ApiError } from './errors'
import type { ErrorCode } from './errors'
import { FeatureToggles } from './features'

/**
 * Command contract.
 *
 * Clients send ONLY a validated, bounded intent. They never send an actor, role, timestamp,
 * resulting state, projection or version. The server derives the actor from the verified
 * identity and membership, supplies timestamps/ids, runs the pure reducer and commits.
 *
 * Wire envelope:   { commandId, encounterId, command }
 * `commandId` is a client-generated UUID used as the idempotency key (unique per encounter).
 */

const turnGuard = { expectedTurnOccurrenceId: Uuid }

const cmd = <K extends string, S extends z.ZodRawShape>(kind: K, shape: S) =>
  z.strictObject({ kind: z.literal(kind), ...shape })

// ---- State commands (commit through the encounter CAS pipeline) ---------------------------------

// Lobby / initiative
const InitiativeSubmit = cmd('initiative.submit', { initiative: boundedInt(-20, 100) })
const InitiativeSet = cmd('initiative.set', {
  slotId: Uuid,
  initiative: boundedInt(-20, 100).nullable(),
  tiebreak: boundedInt(0, 1000).optional(),
})
const ParticipantAddTemporary = cmd('participant.add_temporary', { displayName: shortText })
const CombatBegin = cmd('combat.begin', {})

// Turn control
const TurnAdvance = cmd('turn.advance', turnGuard)
const TurnEndMine = cmd('turn.end_mine', turnGuard)
const TurnSelect = cmd('turn.select', { ...turnGuard, slotId: Uuid })
const RoundSet = cmd('round.set', { ...turnGuard, round: boundedInt(1, 1000) })
const InterludeResolve = cmd('interlude.resolve', {
  ...turnGuard,
  action: z.discriminatedUnion('kind', [
    z.strictObject({ kind: z.literal('use'), creatureId: Uuid, abilityId: StableId }),
    z.strictObject({ kind: z.literal('skip') }),
  ]),
})

// Damage
const DamageSubmit = cmd('damage.submit', {
  /** Public id of a visible, revealed target (players) or any creature's public id (DM). */
  targetPublicId: PublicId,
  components: DamageComponents,
  /** DM only: attribute the hit to an allied creature (ally -> enemy). Rejected for players. */
  onBehalfOfAllyId: Uuid.optional(),
})
const DamageResolve = cmd('damage.resolve', {
  damageEntryId: Uuid,
  resolution: z.discriminatedUnion('kind', [
    z.strictObject({ kind: z.literal('apply_normal') }),
    z.strictObject({ kind: z.literal('apply_option'), optionId: StableId }),
    z.strictObject({
      kind: z.literal('manual_override'),
      components: z
        .array(z.strictObject({ type: DamageType, effective: boundedInt(0, MAX_COMPONENT_AMOUNT) }))
        .min(1)
        .max(10),
    }),
  ]),
})
const DamageVoid = cmd('damage.void', { damageEntryId: Uuid, reason: shortText.optional() })
const DamageCorrect = cmd('damage.correct', {
  damageEntryId: Uuid,
  components: DamageComponents,
  reason: shortText.optional(),
})

// HP / defeat / resources
const HpAdjust = cmd('hp.adjust', {
  creatureId: Uuid,
  change: z.discriminatedUnion('kind', [
    z.strictObject({ kind: z.literal('heal'), amount: boundedInt(1, 100000) }),
    z.strictObject({
      kind: z.literal('set'),
      field: z.enum(['current', 'max', 'temp']),
      value: boundedInt(0, 100000),
    }),
  ]),
})
const AbilityMarkUsed = cmd('ability.mark_used', {
  creatureId: Uuid,
  abilityId: StableId,
  /** Optional guard: binds the use to the turn the DM is looking at. */
  expectedTurnOccurrenceId: Uuid.optional(),
})
const AbilityUndoUse = cmd('ability.undo_use', { creatureId: Uuid, abilityId: StableId })
const ResourceSet = cmd('resource.set', {
  creatureId: Uuid,
  resourceId: StableId,
  value: z.discriminatedUnion('kind', [
    z.strictObject({ kind: z.literal('counter'), current: boundedInt(0, 999) }),
    z.strictObject({ kind: z.literal('recharge'), ready: z.boolean() }),
  ]),
})
const ConcentrationSet = cmd('concentration.set', {
  creatureId: Uuid,
  action: z.discriminatedUnion('kind', [
    z.strictObject({ kind: z.literal('start'), abilityId: StableId.nullable(), label: shortText }),
    z.strictObject({ kind: z.literal('end') }),
  ]),
})
const CreatureConfirmDefeat = cmd('creature.confirm_defeat', {
  creatureId: Uuid,
  /** Optional "Make Your Mark" credit at confirmation. Never required. */
  markParticipantId: Uuid.optional(),
})
const CreatureRestore = cmd('creature.restore', {
  creatureId: Uuid,
  hp: boundedInt(1, 100000).optional(),
})

// Prompts
const PromptResolve = cmd('prompt.resolve', {
  promptId: Uuid,
  resolution: z.strictObject({
    outcome: z.enum([
      'maintained',
      'lost',
      'recharged',
      'not_recharged',
      'continued',
      'acknowledged',
      'reviewed',
    ]),
  }),
})
const PromptDefer = cmd('prompt.defer', { promptId: Uuid })
const PromptDismiss = cmd('prompt.dismiss', { promptId: Uuid })

// Creature roster overrides
const CreatureSetVisibility = cmd('creature.set_visibility', {
  creatureId: Uuid,
  visibility: Visibility,
})
const CreatureSetPublicLabel = cmd('creature.set_public_label', {
  creatureId: Uuid,
  label: shortText,
})
const CreatureAdd = cmd('creature.add', {
  /** Library id; the server loads the definition and snapshots it. Never a client-supplied stat block. */
  creatureRecordId: Uuid,
  count: boundedInt(1, 10),
  allegiance: Allegiance,
  visibility: Visibility,
  grouping: z.enum(['individual', 'shared']),
  initiative: boundedInt(-20, 100).nullable().optional(),
})
const CreatureDuplicate = cmd('creature.duplicate', {
  creatureId: Uuid,
  visibility: Visibility.optional(),
})
const CreatureRemove = cmd('creature.remove', { creatureId: Uuid, confirm: z.literal(true) })
const SlotRegroup = cmd('slot.regroup', {
  creatureId: Uuid,
  target: z.discriminatedUnion('kind', [
    z.strictObject({ kind: z.literal('join_slot'), slotId: Uuid }),
    z.strictObject({ kind: z.literal('own_slot'), initiative: boundedInt(-20, 100).nullable() }),
  ]),
})

// Lifecycle / settings / awards
const EncounterPause = cmd('encounter.pause', {})
const EncounterResume = cmd('encounter.resume', {})
const EncounterEnd = cmd('encounter.end', {
  confirm: z.literal(true),
  /** Finish even if unresolved damage/prompts remain (otherwise `unresolved_items`). */
  finishWithUnresolved: z.boolean().optional(),
})
const EncounterAbandon = cmd('encounter.abandon', { confirm: z.literal(true) })
const AwardSet = cmd('award.set', {
  award: z.strictObject({ participantId: Uuid, creatureId: Uuid.optional() }).nullable(),
})
const FeaturesSet = cmd('features.set', { patch: FeatureToggles.partial() })

// ---- Row commands (independent rows; row-level guards, no encounter CAS) --------------------

const SeatRelease = cmd('seat.release', { participantId: Uuid })
const EncounterKeep = cmd('encounter.keep', { keep: z.boolean() })
const EncounterDelete = cmd('encounter.delete', { confirm: z.literal(true) })

const NicknameSet = cmd('nickname.set', {
  creaturePublicId: PublicId,
  nickname: z.string().trim().min(1).max(NICKNAME_MAX),
})
const IntelUpdate = cmd('intel.update', {
  creaturePublicId: PublicId,
  /** Row revision the edit was based on; stale edits get `stale_revision` and refetch. */
  expectedRev: boundedInt(0, 1_000_000),
  patch: CreatureIntelPatch,
})
const JournalAdd = cmd('journal.add', {
  creaturePublicId: PublicId,
  text: z.string().trim().min(1).max(500),
})
const NotesSave = cmd('notes.save', { text: z.string().max(NOTE_MAX) })
const SuggestionUpsert = cmd('suggestion.upsert', {
  recipientParticipantId: Uuid,
  text: z.string().trim().min(1).max(SUGGESTION_MAX),
})
const SuggestionDismiss = cmd('suggestion.dismiss', { suggestionId: Uuid })
const SuggestionDismissAll = cmd('suggestion.dismiss_all', {})
const SuggestionsSetOptOut = cmd('suggestions.set_opt_out', { optOut: z.boolean() })

export const ALL_COMMAND_SCHEMAS = [
  InitiativeSubmit,
  InitiativeSet,
  ParticipantAddTemporary,
  CombatBegin,
  TurnAdvance,
  TurnEndMine,
  TurnSelect,
  RoundSet,
  InterludeResolve,
  DamageSubmit,
  DamageResolve,
  DamageVoid,
  DamageCorrect,
  HpAdjust,
  AbilityMarkUsed,
  AbilityUndoUse,
  ResourceSet,
  ConcentrationSet,
  CreatureConfirmDefeat,
  CreatureRestore,
  PromptResolve,
  PromptDefer,
  PromptDismiss,
  CreatureSetVisibility,
  CreatureSetPublicLabel,
  CreatureAdd,
  CreatureDuplicate,
  CreatureRemove,
  SlotRegroup,
  EncounterPause,
  EncounterResume,
  EncounterEnd,
  EncounterAbandon,
  AwardSet,
  FeaturesSet,
  SeatRelease,
  EncounterKeep,
  EncounterDelete,
  NicknameSet,
  IntelUpdate,
  JournalAdd,
  NotesSave,
  SuggestionUpsert,
  SuggestionDismiss,
  SuggestionDismissAll,
  SuggestionsSetOptOut,
] as const

export const Command = z.discriminatedUnion('kind', ALL_COMMAND_SCHEMAS)
export type Command = z.infer<typeof Command>
export type CommandKind = Command['kind']
export type CommandOf<K extends CommandKind> = Extract<Command, { kind: K }>

export const CommandEnvelope = z.strictObject({
  /** Client-generated idempotency key, unique per encounter. */
  commandId: Uuid,
  encounterId: Uuid,
  command: Command,
})
export type CommandEnvelope = z.infer<typeof CommandEnvelope>

// ---- Authorization / semantics registry --------------------------------------------------------

/**
 * Who may call a command and which checks the server must make beyond lifecycle:
 *  owner                 authenticated DM owner of the encounter
 *  seat_active           claimed seat of the participant whose turn it currently is
 *  seat                  any claimed seat in the encounter
 *  seat_revealed_target  claimed seat + target is visible AND revealed to players
 *  seat_collab_unlocked  claimed seat + collaboration unlocked (round >= unlock round) + revealed target
 *  seat_recipient        claimed seat that is the suggestion recipient
 */
export type Authorization =
  | 'owner'
  | 'seat'
  | 'seat_active'
  | 'seat_revealed_target'
  | 'seat_collab_unlocked'
  | 'seat_recipient'
  | 'owner_or_seat_revealed_target'

export interface CommandMeta {
  /** Roles allowed to *attempt* the command (the server derives the role, never the client). */
  actors: readonly Exclude<ActorT, 'system'>[]
  authorization: Authorization
  /** Encounter lifecycle states in which the command may run. */
  lifecycle: readonly EncounterStatusT[]
  /**
   * cas: reduce the private state and commit via the encounter CAS RPC (state + projections +
   * receipt + version bump atomically).
   * row: independent collaboration/administrative row write with its own guards and receipt,
   * never touching mechanical state or the encounter version.
   */
  commit: 'cas' | 'row'
  /** Whether `expectedTurnOccurrenceId` is bound (stale advancing intent is a safe no-op). */
  turnGuard: 'required' | 'optional' | 'none'
  /** Error codes this command can return in addition to the universal ones. */
  errors: readonly ErrorCode[]
  /** Short description of the data returned in `result.data`. */
  output: string
}

const LIVE = ['active', 'paused'] as const
const ACTIVE = ['active'] as const

export const COMMAND_META = {
  'initiative.submit': {
    actors: ['player'],
    authorization: 'seat',
    lifecycle: ['lobby'],
    commit: 'cas',
    turnGuard: 'none',
    errors: [],
    output: 'none',
  },
  'initiative.set': {
    actors: ['dm'],
    authorization: 'owner',
    lifecycle: ['lobby', 'active', 'paused'],
    commit: 'cas',
    turnGuard: 'none',
    errors: ['target_not_found'],
    output: 'none',
  },
  'participant.add_temporary': {
    actors: ['dm'],
    authorization: 'owner',
    lifecycle: ['lobby'],
    commit: 'cas',
    turnGuard: 'none',
    errors: [],
    output: '{ participantId }',
  },
  'combat.begin': {
    actors: ['dm'],
    authorization: 'owner',
    lifecycle: ['lobby'],
    commit: 'cas',
    turnGuard: 'none',
    errors: ['unresolved_items'],
    output: '{ turnOccurrenceId }',
  },
  'turn.advance': {
    actors: ['dm'],
    authorization: 'owner',
    lifecycle: ACTIVE,
    commit: 'cas',
    turnGuard: 'required',
    errors: ['stale_turn_occurrence', 'interlude_pending'],
    output: '{ turnOccurrenceId | null }',
  },
  'turn.end_mine': {
    actors: ['player'],
    authorization: 'seat_active',
    lifecycle: ACTIVE,
    commit: 'cas',
    turnGuard: 'required',
    errors: ['stale_turn_occurrence', 'not_active_turn', 'wrong_seat'],
    output: '{ turnOccurrenceId | null }',
  },
  'turn.select': {
    actors: ['dm'],
    authorization: 'owner',
    lifecycle: LIVE,
    commit: 'cas',
    turnGuard: 'required',
    errors: ['stale_turn_occurrence', 'target_not_found'],
    output: '{ turnOccurrenceId }',
  },
  'round.set': {
    actors: ['dm'],
    authorization: 'owner',
    lifecycle: LIVE,
    commit: 'cas',
    turnGuard: 'required',
    errors: ['stale_turn_occurrence'],
    output: 'none',
  },
  'interlude.resolve': {
    actors: ['dm'],
    authorization: 'owner',
    lifecycle: ACTIVE,
    commit: 'cas',
    turnGuard: 'required',
    errors: ['stale_turn_occurrence', 'target_not_found'],
    output: 'none',
  },
  'damage.submit': {
    actors: ['player', 'dm'],
    authorization: 'owner_or_seat_revealed_target',
    lifecycle: ACTIVE,
    commit: 'cas',
    turnGuard: 'none',
    errors: ['target_not_found', 'ledger_full', 'forbidden'],
    output: '{ damageEntryId, status: "applied" | "pending" }',
  },
  'damage.resolve': {
    actors: ['dm'],
    authorization: 'owner',
    lifecycle: LIVE,
    commit: 'cas',
    turnGuard: 'none',
    errors: ['target_not_found'],
    output: 'none',
  },
  'damage.void': {
    actors: ['dm'],
    authorization: 'owner',
    lifecycle: LIVE,
    commit: 'cas',
    turnGuard: 'none',
    errors: ['target_not_found'],
    output: '{ reviewPromptIds }',
  },
  'damage.correct': {
    actors: ['dm'],
    authorization: 'owner',
    lifecycle: LIVE,
    commit: 'cas',
    turnGuard: 'none',
    errors: ['target_not_found', 'ledger_full'],
    output: '{ damageEntryId, reviewPromptIds }',
  },
  'hp.adjust': {
    actors: ['dm'],
    authorization: 'owner',
    lifecycle: LIVE,
    commit: 'cas',
    turnGuard: 'none',
    errors: ['target_not_found', 'ledger_full'],
    output: 'none',
  },
  'ability.mark_used': {
    actors: ['dm'],
    authorization: 'owner',
    lifecycle: LIVE,
    commit: 'cas',
    turnGuard: 'optional',
    errors: ['target_not_found', 'stale_turn_occurrence'],
    output: 'none',
  },
  'ability.undo_use': {
    actors: ['dm'],
    authorization: 'owner',
    lifecycle: LIVE,
    commit: 'cas',
    turnGuard: 'none',
    errors: ['target_not_found'],
    output: 'none',
  },
  'resource.set': {
    actors: ['dm'],
    authorization: 'owner',
    lifecycle: LIVE,
    commit: 'cas',
    turnGuard: 'none',
    errors: ['target_not_found'],
    output: 'none',
  },
  'concentration.set': {
    actors: ['dm'],
    authorization: 'owner',
    lifecycle: LIVE,
    commit: 'cas',
    turnGuard: 'none',
    errors: ['target_not_found'],
    output: 'none',
  },
  'creature.confirm_defeat': {
    actors: ['dm'],
    authorization: 'owner',
    lifecycle: LIVE,
    commit: 'cas',
    turnGuard: 'none',
    errors: ['target_not_found'],
    output: 'none',
  },
  'creature.restore': {
    actors: ['dm'],
    authorization: 'owner',
    lifecycle: LIVE,
    commit: 'cas',
    turnGuard: 'none',
    errors: ['target_not_found'],
    output: 'none',
  },
  'prompt.resolve': {
    actors: ['dm'],
    authorization: 'owner',
    lifecycle: LIVE,
    commit: 'cas',
    turnGuard: 'none',
    errors: ['target_not_found'],
    output: 'none',
  },
  'prompt.defer': {
    actors: ['dm'],
    authorization: 'owner',
    lifecycle: LIVE,
    commit: 'cas',
    turnGuard: 'none',
    errors: ['target_not_found'],
    output: 'none',
  },
  'prompt.dismiss': {
    actors: ['dm'],
    authorization: 'owner',
    lifecycle: LIVE,
    commit: 'cas',
    turnGuard: 'none',
    errors: ['target_not_found'],
    output: 'none',
  },
  'creature.set_visibility': {
    actors: ['dm'],
    authorization: 'owner',
    lifecycle: ['lobby', 'active', 'paused'],
    commit: 'cas',
    turnGuard: 'none',
    errors: ['target_not_found'],
    output: 'none',
  },
  'creature.set_public_label': {
    actors: ['dm'],
    authorization: 'owner',
    lifecycle: ['lobby', 'active', 'paused'],
    commit: 'cas',
    turnGuard: 'none',
    errors: ['target_not_found'],
    output: 'none',
  },
  'creature.add': {
    actors: ['dm'],
    authorization: 'owner',
    lifecycle: ['lobby', 'active', 'paused'],
    commit: 'cas',
    turnGuard: 'none',
    errors: ['target_not_found'],
    output: '{ creatureIds, publicIds }',
  },
  'creature.duplicate': {
    actors: ['dm'],
    authorization: 'owner',
    lifecycle: ['lobby', 'active', 'paused'],
    commit: 'cas',
    turnGuard: 'none',
    errors: ['target_not_found'],
    output: '{ creatureId, publicId }',
  },
  'creature.remove': {
    actors: ['dm'],
    authorization: 'owner',
    lifecycle: ['lobby', 'active', 'paused'],
    commit: 'cas',
    turnGuard: 'none',
    errors: ['target_not_found'],
    output: 'none',
  },
  'slot.regroup': {
    actors: ['dm'],
    authorization: 'owner',
    lifecycle: ['lobby', 'active', 'paused'],
    commit: 'cas',
    turnGuard: 'none',
    errors: ['target_not_found'],
    output: 'none',
  },
  'encounter.pause': {
    actors: ['dm'],
    authorization: 'owner',
    lifecycle: ACTIVE,
    commit: 'cas',
    turnGuard: 'none',
    errors: [],
    output: 'none',
  },
  'encounter.resume': {
    actors: ['dm'],
    authorization: 'owner',
    lifecycle: ['paused'],
    commit: 'cas',
    turnGuard: 'none',
    errors: [],
    output: 'none',
  },
  'encounter.end': {
    actors: ['dm'],
    authorization: 'owner',
    lifecycle: LIVE,
    commit: 'cas',
    turnGuard: 'none',
    errors: ['unresolved_items'],
    output: 'none',
  },
  'encounter.abandon': {
    actors: ['dm'],
    authorization: 'owner',
    lifecycle: ['lobby', 'active', 'paused'],
    commit: 'cas',
    turnGuard: 'none',
    errors: [],
    output: 'none',
  },
  'award.set': {
    actors: ['dm'],
    authorization: 'owner',
    lifecycle: ['active', 'paused', 'completed'],
    commit: 'cas',
    turnGuard: 'none',
    errors: ['feature_disabled', 'target_not_found'],
    output: 'none',
  },
  'features.set': {
    actors: ['dm'],
    authorization: 'owner',
    lifecycle: ['lobby', 'active', 'paused'],
    commit: 'cas',
    turnGuard: 'none',
    errors: [],
    output: 'none',
  },
  'seat.release': {
    actors: ['dm'],
    authorization: 'owner',
    lifecycle: ['lobby', 'active', 'paused'],
    commit: 'row',
    turnGuard: 'none',
    errors: ['target_not_found'],
    output: 'none',
  },
  'encounter.keep': {
    actors: ['dm'],
    authorization: 'owner',
    lifecycle: ['completed'],
    commit: 'row',
    turnGuard: 'none',
    errors: [],
    output: 'none',
  },
  'encounter.delete': {
    actors: ['dm'],
    authorization: 'owner',
    lifecycle: ['lobby', 'completed', 'abandoned'],
    commit: 'row',
    turnGuard: 'none',
    errors: [],
    output: 'none',
  },
  'nickname.set': {
    actors: ['player'],
    authorization: 'seat_collab_unlocked',
    lifecycle: LIVE,
    commit: 'row',
    turnGuard: 'none',
    errors: ['collaboration_locked', 'feature_disabled', 'target_not_found'],
    output: '{ eventId }',
  },
  'intel.update': {
    actors: ['player'],
    authorization: 'seat_collab_unlocked',
    lifecycle: LIVE,
    commit: 'row',
    turnGuard: 'none',
    errors: ['collaboration_locked', 'feature_disabled', 'target_not_found', 'stale_revision'],
    output: '{ rev }',
  },
  'journal.add': {
    actors: ['player'],
    authorization: 'seat_collab_unlocked',
    lifecycle: LIVE,
    commit: 'row',
    turnGuard: 'none',
    errors: ['collaboration_locked', 'feature_disabled', 'target_not_found'],
    output: '{ entryId }',
  },
  'notes.save': {
    actors: ['player'],
    authorization: 'seat',
    lifecycle: ['lobby', 'active', 'paused', 'completed'],
    commit: 'row',
    turnGuard: 'none',
    errors: [],
    output: 'none',
  },
  'suggestion.upsert': {
    actors: ['player'],
    authorization: 'seat',
    lifecycle: ACTIVE,
    commit: 'row',
    turnGuard: 'none',
    errors: ['feature_disabled', 'collaboration_locked', 'target_not_found'],
    output: '{ suggestionId }',
  },
  'suggestion.dismiss': {
    actors: ['player'],
    authorization: 'seat_recipient',
    lifecycle: ACTIVE,
    commit: 'row',
    turnGuard: 'none',
    errors: ['target_not_found'],
    output: 'none',
  },
  'suggestion.dismiss_all': {
    actors: ['player'],
    authorization: 'seat',
    lifecycle: ACTIVE,
    commit: 'row',
    turnGuard: 'none',
    errors: [],
    output: 'none',
  },
  'suggestions.set_opt_out': {
    actors: ['player'],
    authorization: 'seat',
    lifecycle: ['lobby', 'active', 'paused'],
    commit: 'row',
    turnGuard: 'none',
    errors: [],
    output: 'none',
  },
} as const satisfies Record<CommandKind, CommandMeta>

export const COMMAND_KINDS = ALL_COMMAND_SCHEMAS.map((s) => s.shape.kind.value) as CommandKind[]

/** Commands that the optional Stream Deck webhook may issue (DM-scoped, same pipeline/guards). */
export const STREAMDECK_COMMAND_KINDS = [
  'turn.advance',
  'encounter.pause',
  'encounter.resume',
] as const satisfies readonly CommandKind[]

// ---- Results ---------------------------------------------------------------------------------------

export const CommandResult = z.strictObject({
  /**
   * applied: committed now. duplicate: same command id + payload + actor seen before; the stored
   * outcome is returned without reapplying. stale_noop: a stale turn-occurrence guard made the
   * command a safe no-op (still receipted so replays are stable).
   */
  status: z.enum(['applied', 'duplicate', 'stale_noop']),
  commandId: Uuid,
  /** Committed version after this command (or the unchanged current version for a no-op). */
  encounterVersion: boundedInt(0, 1_000_000_000),
  /** Command-specific output, see COMMAND_META[kind].output. Contains no hidden data for players. */
  data: z.record(z.string(), z.unknown()).optional(),
})
export type CommandResult = z.infer<typeof CommandResult>

export const CommandResponse = z.discriminatedUnion('ok', [
  z.strictObject({ ok: z.literal(true), result: CommandResult }),
  z.strictObject({ ok: z.literal(false), error: ApiError }),
])
export type CommandResponse = z.infer<typeof CommandResponse>

// ---- Receipts ----------------------------------------------------------------------------------------

/**
 * Durable idempotency + audit record, unique per (encounterId, commandId), kept for the
 * lifetime of the encounter (not a rolling cache). Reusing a commandId with a different
 * payload hash or actor is rejected with `command_id_reused`.
 */
export const CommandReceipt = z.strictObject({
  encounterId: Uuid,
  commandId: Uuid,
  actorId: Uuid,
  actorRole: Actor,
  kind: z.string().max(64),
  payloadHash: z.string().regex(/^[0-9a-f]{64}$/),
  outcome: z.enum(['applied', 'stale_noop']),
  resultingVersion: boundedInt(0, 1_000_000_000),
  result: CommandResult.shape.data.optional(),
  createdAt: IsoTimestamp,
})
export type CommandReceipt = z.infer<typeof CommandReceipt>

// ---- Join (anonymous player -> seat), outside the member-authenticated command envelope --------------

export const JoinCode = z
  .string()
  .trim()
  .regex(/^[A-Za-z0-9]{8,32}$/, 'Invalid join code.')

export const JoinLookupRequest = z.strictObject({ code: JoinCode })
export const JoinLookupResponse = z.strictObject({
  encounterId: Uuid,
  name: shortText,
  status: EncounterStatus,
  /** Minimal public lobby metadata only. */
  seats: z
    .array(z.strictObject({ participantId: Uuid, displayName: shortText, claimed: z.boolean() }))
    .max(12),
})
export const JoinClaimRequest = z.strictObject({ code: JoinCode, participantId: Uuid })
export const JoinClaimResponse = z.strictObject({ encounterId: Uuid, participantId: Uuid })

export type JoinLookupRequest = z.infer<typeof JoinLookupRequest>
export type JoinLookupResponse = z.infer<typeof JoinLookupResponse>
export type JoinClaimRequest = z.infer<typeof JoinClaimRequest>
export type JoinClaimResponse = z.infer<typeof JoinClaimResponse>
