import { errorResponse } from '../_lib/http'
import { makeError } from '../../src/schemas/errors'

/**
 * POST /api/encounters/command: the single mechanical write endpoint (Phase 0 stub).
 *
 * Production wiring (integration lead): createCommandHandler(deps, auth) with
 *   - an AuthVerifier that validates the Supabase access token server-side,
 *   - SqlEncounterStore/RPC store using the service-role key from server-only env,
 *   - the Phase 1 engine reducer.
 * Until configured it fails closed.
 */
export function POST(_request: Request): Response {
  return errorResponse(makeError('unavailable', 'The command service is not configured.'))
}
