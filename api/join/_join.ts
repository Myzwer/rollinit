import {
  JoinClaimRequest,
  JoinClaimResponse,
  JoinLookupRequest,
  JoinLookupResponse,
} from '../../src/schemas/commands.js'
import { CommandError, makeError, type ApiError } from '../../src/schemas/errors.js'
import { normalizeJoinCode } from '../../src/schemas/join-code.js'
import { sha256Hex } from '../_lib/canonical.js'

/**
 * Anonymous join: a verified (anonymous) session looks up a lobby by code and claims a seat.
 * Only the SHA-256 of the code is ever sent to the database. Wrong, expired and ended codes
 * produce one generic failure; rate limiting and the atomic seat claim live in SQL.
 */

export interface JoinStore {
  lookupLobby(userId: string, codeHash: string): Promise<unknown>
  claimSeat(
    userId: string,
    encounterId: string,
    codeHash: string,
    participantId: string,
  ): Promise<unknown>
}

export type JoinResult<T> = { ok: true; result: T } | { ok: false; error: ApiError }

/** The only code hash: used when a lobby is created or a code replaced, and on lookup/claim. */
export const hashJoinCode = (code: string): string => sha256Hex(normalizeJoinCode(code))

const ALLOWED_FAILURES = {
  lookup: ['invite_invalid', 'rate_limited'],
  claim: ['invite_invalid', 'rate_limited', 'seat_taken'],
} as const

const FAILURE_MESSAGES = {
  invite_invalid: 'That join code did not work.',
  rate_limited: 'Too many attempts. Try again in a few minutes.',
  seat_taken: 'That seat is already taken.',
} as const

function failureFrom(raw: unknown, allowed: readonly (keyof typeof FAILURE_MESSAGES)[]): ApiError {
  const code = (raw as { code?: unknown } | null)?.code
  const known = allowed.find((c) => c === code) ?? 'invite_invalid'
  return makeError(known, FAILURE_MESSAGES[known])
}

const withoutOk = (raw: unknown) => {
  const { ok: _ok, ...rest } = (raw ?? {}) as Record<string, unknown>
  return rest
}

export async function processJoinLookup(
  store: JoinStore,
  userId: string | null,
  body: unknown,
): Promise<JoinResult<JoinLookupResponse>> {
  try {
    if (!userId) throw new CommandError('unauthenticated', 'Sign in to continue.')
    const req = JoinLookupRequest.safeParse(body)
    if (!req.success) return { ok: false, error: failureFrom(null, ALLOWED_FAILURES.lookup) }
    const raw = await store.lookupLobby(userId, hashJoinCode(req.data.code))
    if ((raw as { ok?: unknown } | null)?.ok !== true) {
      return { ok: false, error: failureFrom(raw, ALLOWED_FAILURES.lookup) }
    }
    return { ok: true, result: JoinLookupResponse.parse(withoutOk(raw)) }
  } catch (e) {
    if (e instanceof CommandError) return { ok: false, error: e.error }
    return { ok: false, error: makeError('internal', 'Something went wrong. Try again.') }
  }
}

/**
 * The claim request carries only the code and seat; the encounter is resolved from the code on
 * the server (never accepted from the client), then the seat is claimed atomically in SQL.
 */
export async function processJoinClaim(
  store: JoinStore,
  userId: string | null,
  body: unknown,
): Promise<JoinResult<JoinClaimResponse>> {
  try {
    if (!userId) throw new CommandError('unauthenticated', 'Sign in to continue.')
    const parsed = JoinClaimRequest.safeParse(body)
    if (!parsed.success) return { ok: false, error: failureFrom(null, ALLOWED_FAILURES.claim) }
    const codeHash = hashJoinCode(parsed.data.code)
    const lobby = (await store.lookupLobby(userId, codeHash)) as {
      ok?: unknown
      encounterId?: unknown
    } | null
    if (lobby?.ok !== true || typeof lobby.encounterId !== 'string') {
      return { ok: false, error: failureFrom(lobby, ALLOWED_FAILURES.claim) }
    }
    const raw = await store.claimSeat(
      userId,
      lobby.encounterId,
      codeHash,
      parsed.data.participantId,
    )
    if ((raw as { ok?: unknown } | null)?.ok !== true) {
      return { ok: false, error: failureFrom(raw, ALLOWED_FAILURES.claim) }
    }
    return { ok: true, result: JoinClaimResponse.parse(withoutOk(raw)) }
  } catch (e) {
    if (e instanceof CommandError) return { ok: false, error: e.error }
    return { ok: false, error: makeError('internal', 'Something went wrong. Try again.') }
  }
}
