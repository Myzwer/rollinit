import { createHealthHandler } from './_lib/handlers.js'
import { createServices } from './_server/runtime.js'

/**
 * GET /api/health: reports `ok` only when a service-role read against the database succeeds;
 * unconfigured or unreachable reports `unavailable` (never faked).
 */
export function GET(_request: Request): Promise<Response> {
  const services = createServices(process.env)
  return services ? services.health() : createHealthHandler(async () => false)()
}
