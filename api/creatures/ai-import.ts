import { errorResponse } from '../_lib/http.js'
import { makeError } from '../../src/schemas/errors.js'

/**
 * POST /api/creatures/ai-import: optional, preparation-only AI importer.
 *
 * No provider has been selected or authorized, so this endpoint is disabled. Enabling it needs:
 * the owner's provider choice and spending authorization, a provider implementation registered
 * in `./_ai/provider.ts`, server-only IMPORTER_PROVIDER / IMPORTER_API_KEY, and the production
 * AuthVerifier + LibraryStore (integration lead). Then wire `createAiImportHandler` from
 * `./_handler` with `resolveImporter(process.env)`.
 */
export function POST(_request: Request): Response {
  return errorResponse(
    makeError('feature_disabled', 'No AI provider is configured. Use Import JSON instead.'),
  )
}
