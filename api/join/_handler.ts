import { makeError } from '../../src/schemas/errors'
import { errorResponse, json, readJson } from '../_lib/http'
import type { AuthVerifier } from '../_lib/ports'
import { processJoinClaim, processJoinLookup, type JoinStore } from './_join'

/** Web-standard handlers. The caller must hold a verified (anonymous) session. */
export function createJoinHandlers(store: JoinStore, auth: AuthVerifier) {
  const wrap =
    (run: typeof processJoinLookup | typeof processJoinClaim) =>
    async (request: Request): Promise<Response> => {
      if (request.method !== 'POST') return errorResponse(makeError('invalid_command', 'Use POST.'))
      const identity = await auth.verify(request)
      if (!identity) return errorResponse(makeError('unauthenticated', 'Sign in to continue.'))
      const body = await readJson(request)
      if (!body.ok) return errorResponse(body.error)
      const res = await run(store, identity.userId, body.value)
      return res.ok ? json(res) : errorResponse(res.error)
    }
  return { lookup: wrap(processJoinLookup), claim: wrap(processJoinClaim) }
}
