import { errorResponse } from '../_lib/http.js'
import { withServices } from '../_server/runtime.js'
import { makeError } from '../../src/schemas/errors.js'

/**
 * POST /api/encounters/command: the single command endpoint (engine commands, DM row commands
 * and player collaboration commands; see api/_server/command-handler.ts). Verified Supabase
 * identity, service-role database access from server-only env. Fails closed when unconfigured.
 */
export function POST(request: Request): Promise<Response> {
  return withServices(
    request,
    (s) => s.command,
    () => errorResponse(makeError('unavailable', 'The command service is not configured.')),
  )
}
