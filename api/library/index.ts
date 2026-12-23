import { errorResponse } from '../_lib/http.js'
import { withServices } from '../_server/runtime.js'
import { makeError } from '../../src/schemas/errors.js'

/**
 * POST /api/library: owner-only preparation data (library, roster, prepared encounters,
 * settings, export/restore) over owner-scoped service-role reads and the atomic `library_apply`
 * RPC. Fails closed when unconfigured.
 */
export function POST(request: Request): Promise<Response> {
  return withServices(
    request,
    (s) => s.library,
    () => errorResponse(makeError('unavailable', 'The library service is not configured.')),
  )
}
