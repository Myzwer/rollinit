import { makeError } from '../../src/schemas/errors'
import { errorResponse, json, readJson } from '../_lib/http'
import type { AuthVerifier } from '../_lib/ports'
import { processCollabCommand, type CollabStore } from './_collab'

/** Web-standard handler: identical under Vercel Functions and in tests. */
export function createCollabHandler(store: CollabStore, auth: AuthVerifier) {
  return async function handle(request: Request): Promise<Response> {
    if (request.method !== 'POST') return errorResponse(makeError('invalid_command', 'Use POST.'))
    const identity = await auth.verify(request)
    if (!identity) return errorResponse(makeError('unauthenticated', 'Sign in to continue.'))
    const body = await readJson(request)
    if (!body.ok) return errorResponse(body.error)
    const response = await processCollabCommand(store, identity.userId, body.value)
    return response.ok ? json(response) : errorResponse(response.error)
  }
}
