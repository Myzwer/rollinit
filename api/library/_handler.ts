import { errorResponse, json } from '../_lib/http.js'
import type { AuthVerifier } from '../_lib/ports.js'
import { makeError, type ApiError } from '../../src/schemas/errors.js'
import { formatZodIssues } from '../../src/schemas/import.js'
import { LibraryRequest, runLibraryOp, type LibraryDeps } from './_service.js'

/** Backups are the largest bodies. Stays under the Vercel Hobby request body limit (4.5 MB). */
export const MAX_LIBRARY_BODY_BYTES = 4 * 1024 * 1024

export async function readBoundedJson(
  request: Request,
  limit: number,
): Promise<{ ok: true; value: unknown } | { ok: false; error: ApiError }> {
  const tooLarge = makeError('invalid_command', 'Request too large.')
  if (Number(request.headers.get('content-length') ?? '0') > limit)
    return { ok: false, error: tooLarge }
  const text = await request.text()
  if (new TextEncoder().encode(text).byteLength > limit) return { ok: false, error: tooLarge }
  try {
    return { ok: true, value: JSON.parse(text) }
  } catch {
    return { ok: false, error: makeError('invalid_command', 'Request body must be valid JSON.') }
  }
}

/**
 * Resolve the owner from the verified identity only. Anonymous guests are never owners.
 * Returns the owner id or an error response.
 */
export async function requireOwner(
  request: Request,
  auth: AuthVerifier,
  isOwner: (userId: string) => Promise<boolean>,
): Promise<{ ok: true; ownerId: string } | { ok: false; response: Response }> {
  const identity = await auth.verify(request)
  if (!identity) {
    return {
      ok: false,
      response: errorResponse(makeError('unauthenticated', 'Sign in to continue.')),
    }
  }
  if (identity.isAnonymous || !(await isOwner(identity.userId))) {
    return { ok: false, response: errorResponse(makeError('forbidden', 'You cannot do that.')) }
  }
  return { ok: true, ownerId: identity.userId }
}

/** POST /api/library `{ op, ...input }` -> `{ ok: true, value }` | `{ ok: false, error }`. */
export function createLibraryHandler(deps: LibraryDeps, auth: AuthVerifier) {
  return async function handle(request: Request): Promise<Response> {
    if (request.method !== 'POST') return errorResponse(makeError('invalid_command', 'Use POST.'))
    const owner = await requireOwner(request, auth, (id) => deps.store.isOwner(id))
    if (!owner.ok) return owner.response
    const body = await readBoundedJson(request, MAX_LIBRARY_BODY_BYTES)
    if (!body.ok) return errorResponse(body.error)
    const parsed = LibraryRequest.safeParse(body.value)
    if (!parsed.success) {
      return errorResponse(
        makeError('invalid_command', 'The request is not valid.', {
          issues: formatZodIssues(parsed.error),
        }),
      )
    }
    try {
      const result = await runLibraryOp(deps, owner.ownerId, parsed.data)
      return result.ok ? json(result) : errorResponse(result.error)
    } catch (e) {
      console.error('library op failed', parsed.data.op, e instanceof Error ? e.message : e)
      return errorResponse(makeError('internal', 'Something went wrong. Nothing was changed.'))
    }
  }
}
