import { createHealthHandler } from './_lib/handlers'

/**
 * Phase 0 route stub. The production database check (service-role RPC ping) is wired by the
 * combat engine workstream; until then the endpoint honestly reports `unavailable` instead of faking ok.
 */
export const GET = createHealthHandler(async () => false)
