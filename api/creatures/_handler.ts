import { z } from 'zod'
import { errorResponse, json } from '../_lib/http.js'
import type { AuthVerifier } from '../_lib/ports.js'
import { makeError } from '../../src/schemas/errors.js'
import { formatZodIssues } from '../../src/schemas/import.js'
import { readBoundedJson, requireOwner } from '../library/_handler.js'
import { runLibraryOp, type LibraryDeps } from '../library/_service.js'
import type { ImporterStatus } from './_ai/config.js'
import { runAiExtraction } from './_ai/importer.js'

export const AiImportRequest = z.strictObject({
  sourceText: z.string().max(60_000),
  /** Keep the supplied source text privately with the saved creature. */
  keepSource: z.boolean().optional(),
})

export interface AiImportDeps extends LibraryDeps {
  importer: ImporterStatus
  /** The versioned ingestion prompt (docs/ingestion-spec-v1.md). */
  instructions: string
}

/**
 * POST /api/creatures/ai-import: owner-only, preparation-only. Disabled unless BOTH a provider
 * is configured server-side and the owner enabled the importer in Settings. A valid result is
 * saved through the same library pipeline as a JSON import; invalid output is never saved.
 */
export function createAiImportHandler(deps: AiImportDeps, auth: AuthVerifier) {
  return async function handle(request: Request): Promise<Response> {
    if (request.method !== 'POST') return errorResponse(makeError('invalid_command', 'Use POST.'))
    const owner = await requireOwner(request, auth, (id) => deps.store.isOwner(id))
    if (!owner.ok) return owner.response

    if (deps.importer.status !== 'ready') {
      return errorResponse(
        makeError('feature_disabled', 'No AI provider is configured. Use Import JSON instead.'),
      )
    }
    const settings = await deps.store.getSettings(owner.ownerId)
    if (!settings?.aiImporter.enabled) {
      return errorResponse(
        makeError('feature_disabled', 'The AI importer is turned off in Settings.'),
      )
    }

    const body = await readBoundedJson(request, 256 * 1024)
    if (!body.ok) return errorResponse(body.error)
    const parsed = AiImportRequest.safeParse(body.value)
    if (!parsed.success) {
      return errorResponse(
        makeError('invalid_command', 'The request is not valid.', {
          issues: formatZodIssues(parsed.error),
        }),
      )
    }

    const outcome = await runAiExtraction({
      provider: deps.importer.provider,
      limits: deps.importer.limits,
      instructions: deps.instructions,
      sourceText: parsed.data.sourceText,
    })
    if (!outcome.ok) {
      const code = outcome.reason === 'provider_error' ? 'unavailable' : 'invalid_command'
      const message =
        outcome.reason === 'invalid_output'
          ? 'The AI result did not pass validation. Nothing was saved.'
          : (outcome.errors[0]?.message ?? 'Nothing was saved.')
      return errorResponse(makeError(code, message, { issues: outcome.errors.slice(0, 20) }))
    }

    const saved = await runLibraryOp(deps, owner.ownerId, {
      op: 'creatures.import',
      source: outcome.creature,
      ...(parsed.data.keepSource ? { privateSourceText: parsed.data.sourceText } : {}),
    })
    if (!saved.ok) return errorResponse(saved.error)
    return json({
      ok: true,
      value: { record: saved.value, attempts: outcome.attempts, usage: outcome.usage },
    })
  }
}
