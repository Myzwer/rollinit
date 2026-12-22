import { errorResponse } from '../_lib/http'
import { withServices } from '../_server/runtime'
import { makeError } from '../../src/schemas/errors'

/**
 * POST /api/encounters/snapshot `{ encounterId }`: the caller's authorized snapshot (DM private
 * state for the owner; allowlisted projections + own collaboration data for a seat holder).
 */
export function POST(request: Request): Promise<Response> {
  return withServices(
    request,
    (s) => s.snapshot,
    () => errorResponse(makeError('unavailable', 'The encounter service is not configured.')),
  )
}
