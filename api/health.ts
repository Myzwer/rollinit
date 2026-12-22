import { createHealthHandler } from './_lib/handlers'
import { createServices } from './_server/runtime'

/**
 * GET /api/health: reports `ok` only when a service-role read against the database succeeds;
 * unconfigured or unreachable reports `unavailable` (never faked).
 */
export const GET = createHealthHandler(async () => {
  const services = createServices(process.env)
  return services ? services.store.ping() : false
})
