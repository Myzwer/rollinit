import { ERROR_CODES, makeError, type ApiError } from '../../src/schemas/errors.js'

export const MAX_BODY_BYTES = 64 * 1024

const baseHeaders = {
  'content-type': 'application/json; charset=utf-8',
  'cache-control': 'no-store',
  'x-content-type-options': 'nosniff',
} as const

export function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: baseHeaders })
}

export function errorResponse(error: ApiError): Response {
  return json({ ok: false, error }, ERROR_CODES[error.code].http)
}

/** Read a bounded JSON body. Returns an ApiError instead of throwing. */
export async function readJson(
  request: Request,
): Promise<{ ok: true; value: unknown } | { ok: false; error: ApiError }> {
  const declared = Number(request.headers.get('content-length') ?? '0')
  if (declared > MAX_BODY_BYTES)
    return { ok: false, error: makeError('invalid_command', 'Request too large.') }
  const text = await request.text()
  if (new TextEncoder().encode(text).byteLength > MAX_BODY_BYTES) {
    return { ok: false, error: makeError('invalid_command', 'Request too large.') }
  }
  try {
    return { ok: true, value: JSON.parse(text) }
  } catch {
    return { ok: false, error: makeError('invalid_command', 'Request body must be valid JSON.') }
  }
}
