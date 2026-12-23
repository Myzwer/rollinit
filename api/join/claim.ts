import { errorResponse } from '../_lib/http.js'
import { withServices } from '../_server/runtime.js'
import { makeError } from '../../src/schemas/errors.js'

/** POST /api/join/claim `{ code, participantId }`: atomically claim a seat (anonymous session). */
export function POST(request: Request): Promise<Response> {
  return withServices(
    request,
    (s) => s.joinClaim,
    () => errorResponse(makeError('unavailable', 'Joining is not configured.')),
  )
}
