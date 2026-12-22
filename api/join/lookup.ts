import { errorResponse } from '../_lib/http'
import { withServices } from '../_server/runtime'
import { makeError } from '../../src/schemas/errors'

/** POST /api/join/lookup `{ code }`: find a lobby by code (names-only seat list). */
export function POST(request: Request): Promise<Response> {
  return withServices(
    request,
    (s) => s.joinLookup,
    () => errorResponse(makeError('unavailable', 'Joining is not configured.')),
  )
}
