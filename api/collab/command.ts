import { errorResponse } from '../_lib/http'
import { makeError } from '../../src/schemas/errors'

/**
 * POST /api/collab/command: player collaboration row commands (nickname, intel, journal, private
 * notes, suggestions). Built by `createCollabHandler(new SqlCollabStore(serviceRoleDb), auth)`
 * once the integration lead provides the server-side Supabase token verifier and service-role
 * executor (CONTRACTS.md open question 2). Until configured it fails closed.
 */
export function POST(_request: Request): Response {
  return errorResponse(makeError('unavailable', 'The collaboration service is not configured.'))
}
