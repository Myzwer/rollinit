import { HealthResponse } from '../../src/schemas/contracts.js'
import { makeError } from '../../src/schemas/errors.js'
import { errorResponse, json, readJson } from './http.js'
import { processCommand } from './pipeline.js'
import type { AuthVerifier, PipelineDeps } from './ports.js'

/** Web-standard handler factories: identical behaviour under Vercel Functions and in tests. */

export function createCommandHandler(deps: PipelineDeps, auth: AuthVerifier) {
  return async function handle(request: Request): Promise<Response> {
    if (request.method !== 'POST') return errorResponse(makeError('invalid_command', 'Use POST.'))
    const identity = await auth.verify(request)
    if (!identity) return errorResponse(makeError('unauthenticated', 'Sign in to continue.'))
    const body = await readJson(request)
    if (!body.ok) return errorResponse(body.error)
    const response = await processCommand(deps, identity.userId, body.value)
    return response.ok ? json(response) : errorResponse(response.error)
  }
}

export function createHealthHandler(check: () => Promise<boolean>) {
  return async function handle(): Promise<Response> {
    const database = await check().catch(() => false)
    const body = HealthResponse.parse({
      status: database ? 'ok' : 'unavailable',
      checkedAt: new Date().toISOString(),
      database: database ? 'ok' : 'unreachable',
      ...(database ? {} : { guidance: 'The database could not be reached. Try again shortly.' }),
    })
    return json(body, database ? 200 : 503)
  }
}
