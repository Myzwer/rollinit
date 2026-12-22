import { errorResponse } from '../_lib/http'
import { createServices } from '../_server/runtime'
import { makeError } from '../../src/schemas/errors'

/**
 * POST /api/encounters/command: the single mechanical write endpoint.
 *
 * Verified Supabase identity -> frozen command pipeline -> combat engine reducer -> atomic CAS
 * commit RPC (service role, server-only env). Fails closed with `unavailable` when the server
 * is not configured.
 */
export async function POST(request: Request): Promise<Response> {
  const services = createServices(process.env)
  if (!services) {
    return errorResponse(makeError('unavailable', 'The command service is not configured.'))
  }
  return services.commandHandler(request)
}
