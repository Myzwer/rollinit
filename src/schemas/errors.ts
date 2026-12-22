import { z } from 'zod'

/**
 * Explicit, closed set of command/API errors. Messages must never contain hidden data, stack
 * traces or internal ids. A hidden target is reported as `target_not_found`, identical to a
 * nonexistent one, so existence cannot be probed.
 */
export const ERROR_CODES = {
  unauthenticated: { http: 401, retryable: false, recoverable: false },
  forbidden: { http: 403, retryable: false, recoverable: false },
  not_a_member: { http: 403, retryable: false, recoverable: false },
  wrong_seat: { http: 403, retryable: false, recoverable: false },
  not_active_turn: { http: 403, retryable: false, recoverable: true },
  feature_disabled: { http: 403, retryable: false, recoverable: false },
  collaboration_locked: { http: 403, retryable: false, recoverable: true },
  invalid_command: { http: 400, retryable: false, recoverable: true },
  unknown_command: { http: 400, retryable: false, recoverable: false },
  invalid_lifecycle: { http: 409, retryable: false, recoverable: true },
  target_not_found: { http: 404, retryable: false, recoverable: true },
  /** Same-device stale intent: another actor already advanced this turn occurrence. */
  stale_turn_occurrence: { http: 409, retryable: false, recoverable: true },
  /** CAS conflict that survived bounded server retries, or the command became invalid. */
  version_conflict: { http: 409, retryable: true, recoverable: true },
  /** Same command id reused with a different payload or actor. */
  command_id_reused: { http: 409, retryable: false, recoverable: false },
  interlude_pending: { http: 409, retryable: false, recoverable: true },
  unresolved_items: { http: 409, retryable: false, recoverable: true },
  ledger_full: { http: 409, retryable: false, recoverable: false },
  stale_revision: { http: 409, retryable: true, recoverable: true },
  invite_invalid: { http: 403, retryable: false, recoverable: false },
  seat_taken: { http: 409, retryable: false, recoverable: true },
  rate_limited: { http: 429, retryable: true, recoverable: true },
  unsupported: { http: 422, retryable: false, recoverable: false },
  unavailable: { http: 503, retryable: true, recoverable: true },
  internal: { http: 500, retryable: false, recoverable: false },
} as const

export type ErrorCode = keyof typeof ERROR_CODES
export const ErrorCodeSchema = z.enum(Object.keys(ERROR_CODES) as [ErrorCode, ...ErrorCode[]])

export const ApiError = z.strictObject({
  code: ErrorCodeSchema,
  /** Safe human-readable message. No hidden data, no internals. */
  message: z.string().max(300),
  retryable: z.boolean(),
  recoverable: z.boolean(),
  /** Latest committed version, so a stale client can refetch. Only the version number. */
  currentVersion: z.int().min(0).optional(),
  /** Field-level validation messages for invalid_command (path + message only). */
  issues: z
    .array(z.strictObject({ path: z.string().max(200), message: z.string().max(300) }))
    .max(20)
    .optional(),
})
export type ApiError = z.infer<typeof ApiError>

export function makeError(
  code: ErrorCode,
  message: string,
  extra: Partial<Pick<ApiError, 'currentVersion' | 'issues'>> = {},
): ApiError {
  const meta = ERROR_CODES[code]
  return { code, message, retryable: meta.retryable, recoverable: meta.recoverable, ...extra }
}

/** Typed error thrown inside server pipeline code; converted to an ApiError response. */
export class CommandError extends Error {
  readonly error: ApiError
  constructor(
    code: ErrorCode,
    message: string,
    extra: Partial<Pick<ApiError, 'currentVersion' | 'issues'>> = {},
  ) {
    super(message)
    this.name = 'CommandError'
    this.error = makeError(code, message, extra)
  }
}
