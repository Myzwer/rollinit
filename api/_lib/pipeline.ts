import {
  CommandEnvelope,
  COMMAND_META,
  type Command,
  type CommandResponse,
} from '../../src/schemas/commands.js'
import { CommandError, makeError, type ApiError } from '../../src/schemas/errors.js'
import type { LiveStateV1 } from '../../src/schemas/live-state.js'
import { payloadHash } from './canonical.js'
import type { ActorAccess, EncounterRecord, PipelineDeps } from './ports.js'

/**
 * The only way a mechanical command reaches state:
 *
 *   verified identity -> strict envelope validation -> trusted actor/role from DB membership ->
 *   COMMAND_META role + authorization + lifecycle + turn-occurrence guard -> pure reducer ->
 *   atomic CAS commit (state + projections + receipt + version) with bounded retries.
 *
 * The client never supplies state, actor, role, seat, version or timestamps. A failed command is
 * not receipted and not applied. Every retry re-runs ALL checks against the fresh state, so a
 * command that became invalid (or stale) in the meantime is never forced through.
 */

const DEFAULT_CAS_ATTEMPTS = 3

export async function processCommand(
  deps: PipelineDeps,
  userId: string | null,
  rawBody: unknown,
): Promise<CommandResponse> {
  try {
    if (!userId) throw new CommandError('unauthenticated', 'Sign in to continue.')

    const parsed = CommandEnvelope.safeParse(rawBody)
    if (!parsed.success) {
      // An unknown kind is distinguishable from a malformed known command, without echoing input.
      const kind = (rawBody as { command?: { kind?: unknown } } | null)?.command?.kind
      if (typeof kind === 'string' && !(kind in COMMAND_META)) {
        throw new CommandError('unknown_command', 'Unknown command.')
      }
      throw new CommandError('invalid_command', 'The command is not valid.', {
        issues: parsed.error.issues.slice(0, 20).map((i) => ({
          path: i.path.join('.').slice(0, 200),
          message: i.message.slice(0, 300),
        })),
      })
    }
    const { commandId, encounterId, command } = parsed.data
    const meta = COMMAND_META[command.kind]
    if (meta.commit !== 'cas') {
      // Row commands (collaboration/administrative) have their own guarded RPC path.
      throw new CommandError(
        'unsupported',
        'This command is not handled by the encounter pipeline.',
      )
    }

    const hash = payloadHash(command)
    const attempts = deps.maxCasAttempts ?? DEFAULT_CAS_ATTEMPTS
    let lastVersion: number | undefined

    for (let attempt = 1; attempt <= attempts; attempt++) {
      const record = await deps.store.load(encounterId)
      const access = record ? await deps.store.resolveActor(encounterId, userId) : null
      // Missing encounter and non-member are indistinguishable.
      if (!record || !access)
        throw new CommandError('not_a_member', 'You are not part of this encounter.')

      // Order matters: identity/role/lifecycle first, then the stale-intent guard (a double-tapped
      // "end my turn" after the DM advanced is a safe no-op, not an error), then scoped checks.
      // Idempotency first: a retry after a lost response must return the stored outcome even though
      // the state has since moved on (and the command would no longer pass lifecycle checks).
      const prior = await deps.store.findReceipt(encounterId, commandId)
      if (prior) {
        if (prior.actorId !== userId || prior.payloadHash !== hash || prior.kind !== command.kind) {
          throw new CommandError('command_id_reused', 'This command id was already used.')
        }
        return okResult('duplicate', commandId, prior.version, prior.result)
      }

      authorizeBase(command, record, access)
      const stale = checkTurnGuard(command, record)
      if (stale) {
        const out = await deps.store.commit({
          encounterId,
          commandId,
          actorId: userId,
          actorRole: access.role,
          kind: command.kind,
          payloadHash: hash,
          expectedVersion: record.version,
          expectedTurnOccurrence: stale,
          outcome: 'stale_noop',
          newState: null,
          newStatus: null,
          projections: [],
          result: { reason: 'stale_turn_occurrence' },
        })
        if (out.ok) return okResult(out.status, commandId, out.version, out.result)
        if (out.code === 'version_conflict') {
          lastVersion = out.currentVersion
          continue
        }
        throw new CommandError(
          out.code,
          'The command could not be recorded.',
          versionExtra(out.currentVersion),
        )
      }
      authorizeScoped(command, record, access)

      const resolved = deps.resolveContext
        ? await deps.resolveContext({ command, record, access })
        : { libraryDefinitions: {} }
      const outcome = deps.reducer(record.state, command, {
        ...resolved,
        commandId,
        actor: {
          userId,
          role: access.role,
          ...(access.participantId ? { participantId: access.participantId } : {}),
        },
        now: deps.now(),
        nextVersion: record.version + 1,
        newId: deps.newId,
        newPublicId: deps.newPublicId,
      })
      if (!outcome.ok) return { ok: false, error: outcome.error }

      const projections = [
        { audience: 'public', projection: outcome.projections.public },
        ...outcome.projections.seats.map((s) => ({ audience: s.participantId, projection: s })),
      ]
      const committed = await deps.store.commit({
        encounterId,
        commandId,
        actorId: userId,
        actorRole: access.role,
        kind: command.kind,
        payloadHash: hash,
        expectedVersion: record.version,
        expectedTurnOccurrence: record.state.turn?.occurrenceId ?? null,
        outcome: 'applied',
        newState: outcome.state,
        newStatus: outcome.state.status,
        projections,
        result: outcome.data ?? null,
        effects: deps.commitEffects?.(record.state, outcome.state) ?? null,
      })
      if (committed.ok)
        return okResult(committed.status, commandId, committed.version, committed.result)
      if (committed.code === 'version_conflict') {
        lastVersion = committed.currentVersion
        continue // re-read, re-authorize, re-reduce
      }
      throw new CommandError(
        committed.code,
        'The command could not be committed.',
        versionExtra(committed.currentVersion),
      )
    }
    throw new CommandError(
      'version_conflict',
      'The encounter changed while this was processed. Refresh and retry.',
      versionExtra(lastVersion),
    )
  } catch (e) {
    if (e instanceof CommandError) return { ok: false, error: e.error }
    // Never leak internals; the caller logs the original error server-side.
    return { ok: false, error: makeError('internal', 'Something went wrong. Try again.') }
  }
}

const versionExtra = (v: number | undefined) => (v === undefined ? {} : { currentVersion: v })

function okResult(
  status: 'applied' | 'duplicate' | 'stale_noop',
  commandId: string,
  version: number,
  data?: Record<string, unknown>,
): CommandResponse {
  return {
    ok: true,
    result: {
      status,
      commandId,
      encounterVersion: version,
      ...(data && Object.keys(data).length ? { data } : {}),
    },
  }
}

/** Role, membership and lifecycle checks against the TRUSTED record. Throws CommandError. */
export function authorizeBase(
  command: Command,
  record: EncounterRecord,
  access: ActorAccess,
): void {
  const meta = COMMAND_META[command.kind]
  if (!(meta.actors as readonly string[]).includes(access.role)) {
    throw new CommandError('forbidden', 'You cannot do that.')
  }
  if (access.role === 'player' && !access.participantId) {
    throw new CommandError('not_a_member', 'You are not part of this encounter.')
  }
  if (!(meta.lifecycle as readonly string[]).includes(record.state.status)) {
    throw new CommandError('invalid_lifecycle', 'That is not available right now.')
  }
}

/** Per-authorization-kind checks that depend on live state (active seat, revealed target). */
export function authorizeScoped(
  command: Command,
  record: EncounterRecord,
  access: ActorAccess,
): void {
  if (access.role !== 'player' || !access.participantId) return
  const meta = COMMAND_META[command.kind]
  if (meta.authorization === 'seat_active' && !isActiveSeat(record.state, access.participantId)) {
    throw new CommandError('not_active_turn', 'It is not your turn.')
  }
  if (command.kind === 'damage.submit') {
    if (command.onBehalfOfAllyId !== undefined)
      throw new CommandError('forbidden', 'You cannot do that.')
    // Hidden, unrevealed and nonexistent targets are indistinguishable to players.
    const target = record.state.creatures.find((c) => c.publicId === command.targetPublicId)
    if (!target || target.visibility !== 'visible') {
      throw new CommandError('target_not_found', 'Target not found.')
    }
  }
}

/** True when the slot holding the live turn belongs to this participant and has not ended. */
export function isActiveSeat(state: LiveStateV1, participantId: string): boolean {
  const turn = state.turn
  if (!turn || turn.endedAt !== null) return false
  const slot = state.slots.find((s) => s.id === turn.slotId)
  return slot?.kind === 'participant' && slot.participantId === participantId
}

/**
 * Returns the stale occurrence id when the command's guard no longer matches the live turn
 * (safe durable no-op), otherwise null.
 */
export function checkTurnGuard(command: Command, record: EncounterRecord): string | null {
  const meta = COMMAND_META[command.kind]
  if (meta.turnGuard === 'none') return null
  const expected = (command as { expectedTurnOccurrenceId?: string }).expectedTurnOccurrenceId
  if (expected === undefined) return null // 'optional' guard not supplied
  const current = record.state.turn?.occurrenceId ?? null
  return current === expected ? null : expected
}

export type { ApiError }
