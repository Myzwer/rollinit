import type { ApiError, ErrorCode } from '@/schemas/errors'

/**
 * Neutral, player-facing wording for command outcomes. Never explains hidden mechanics: a hidden
 * or nonexistent target reads the same as a defeated or removed one.
 */
const MESSAGES: Partial<Record<ErrorCode, string>> = {
  unauthenticated: 'Your session ended. Rejoin with the encounter code.',
  not_a_member: 'You are no longer seated in this encounter. Rejoin with the encounter code.',
  wrong_seat: 'That is not your seat.',
  forbidden: 'That is not available to players.',
  not_active_turn: 'It is not your turn any more.',
  feature_disabled: 'The DM has turned this off.',
  collaboration_locked: 'Shared notes unlock later in the fight.',
  invalid_command: 'Check the values and try again.',
  invalid_lifecycle: 'That is not available right now.',
  target_not_found: 'That target is not available.',
  stale_turn_occurrence: 'The turn had already moved on.',
  version_conflict: 'The encounter changed. Try again.',
  command_id_reused: 'That was already sent.',
  stale_revision: 'Someone else edited this at the same time. Review and save again.',
  invite_invalid: 'That code did not work. Check it with the DM.',
  seat_taken: 'Someone already took that seat.',
  rate_limited: 'Too many attempts. Wait a few minutes and try again.',
  unavailable: 'The service is not responding. Try again shortly.',
  internal: 'Something went wrong. Try again.',
}

export function playerMessage(error: Pick<ApiError, 'code'>): string {
  return MESSAGES[error.code] ?? 'Something went wrong. Try again.'
}

/** Errors where resending the SAME command id is safe and may succeed. */
export function canRetry(error: Pick<ApiError, 'code' | 'retryable'>): boolean {
  return error.retryable || error.code === 'unavailable' || error.code === 'internal'
}
