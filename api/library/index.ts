import { errorResponse } from '../_lib/http'
import { makeError } from '../../src/schemas/errors'

/**
 * POST /api/library: owner-only preparation data (library, roster, prepared encounters,
 * settings, export/restore).
 *
 * Production wiring (integration lead, once the library write path is decided — CONTRACTS.md
 * open question 5): `createLibraryHandler(deps, auth)` from `./_handler` with a server-side
 * AuthVerifier and a LibraryStore backed by service-role access or privileged library RPCs.
 * Until then it fails closed.
 */
export function POST(_request: Request): Response {
  return errorResponse(makeError('unavailable', 'The library service is not configured.'))
}
