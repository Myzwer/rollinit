import { errorResponse } from '../_lib/http'
import { makeError } from '../../src/schemas/errors'

/**
 * POST /api/join/lookup: find a lobby by code (names-only seat list). Built by
 * `createJoinHandlers(new SqlJoinStore(serviceRoleDb), auth).lookup` once the integration lead
 * provides the server-side token verifier and service-role executor. Fails closed until then.
 */
export function POST(_request: Request): Response {
  return errorResponse(makeError('unavailable', 'Joining is not configured.'))
}
