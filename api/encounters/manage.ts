import { errorResponse } from '../_lib/http.js'
import { withServices } from '../_server/runtime.js'
import { makeError } from '../../src/schemas/errors.js'

/**
 * POST /api/encounters/manage (owner only): `start` a lobby from a prepared encounter,
 * `replace_join_code`, or `list` runs. See api/_server/manage.ts.
 */
export function POST(request: Request): Promise<Response> {
  return withServices(
    request,
    (s) => s.manage,
    () => errorResponse(makeError('unavailable', 'The encounter service is not configured.')),
  )
}
