import { z } from 'zod'
import { Uuid } from '../../src/schemas/common.js'
import { CommandError, makeError } from '../../src/schemas/errors.js'
import { formatZodIssues } from '../../src/schemas/import.js'
import { errorResponse, json, readJson } from '../_lib/http.js'
import type { AuthVerifier } from '../_lib/ports.js'
import { requireOwner } from '../library/_handler.js'
import { ManageRequest, runManageOp, type ManageDeps } from './manage.js'
import type { SnapshotService } from './snapshot.js'

/**
 * Web-standard handlers for the snapshot and owner-management endpoints. Every request is
 * authenticated server-side; owner endpoints additionally require the app_owner account
 * (anonymous sessions are never owners). Internals are logged server-side only.
 */

type Log = (message: string) => void

function internal(log: Log | undefined, what: string, e: unknown): Response {
  if (e instanceof CommandError) return errorResponse(e.error)
  log?.(`${what} failure: ${e instanceof Error ? e.name : 'unknown'}`)
  return errorResponse(makeError('internal', 'Something went wrong. Try again.'))
}

const SnapshotRequest = z.strictObject({ encounterId: Uuid })

/** POST /api/encounters/snapshot `{ encounterId }` -> `{ ok: true, value: EncounterSnapshot }`. */
export function createSnapshotHandler(service: SnapshotService, auth: AuthVerifier, log?: Log) {
  return async function handle(request: Request): Promise<Response> {
    try {
      if (request.method !== 'POST') return errorResponse(makeError('invalid_command', 'Use POST.'))
      const identity = await auth.verify(request)
      if (!identity) return errorResponse(makeError('unauthenticated', 'Sign in to continue.'))
      const body = await readJson(request)
      if (!body.ok) return errorResponse(body.error)
      const parsed = SnapshotRequest.safeParse(body.value)
      if (!parsed.success) {
        return errorResponse(makeError('invalid_command', 'The request is not valid.'))
      }
      const res = await service.fetch(identity.userId, parsed.data.encounterId)
      return res.ok ? json(res) : errorResponse(res.error)
    } catch (e) {
      return internal(log, 'snapshot', e)
    }
  }
}

/** POST /api/encounters/manage `{ op, ... }` (owner only). */
export function createManageHandler(
  deps: ManageDeps,
  auth: AuthVerifier,
  isOwner: (userId: string) => Promise<boolean>,
  log?: Log,
) {
  return async function handle(request: Request): Promise<Response> {
    try {
      if (request.method !== 'POST') return errorResponse(makeError('invalid_command', 'Use POST.'))
      const owner = await requireOwner(request, auth, isOwner)
      if (!owner.ok) return owner.response
      const body = await readJson(request)
      if (!body.ok) return errorResponse(body.error)
      const parsed = ManageRequest.safeParse(body.value)
      if (!parsed.success) {
        return errorResponse(
          makeError('invalid_command', 'The request is not valid.', {
            issues: formatZodIssues(parsed.error),
          }),
        )
      }
      const res = await runManageOp(deps, owner.ownerId, parsed.data)
      return res.ok ? json(res) : errorResponse(res.error)
    } catch (e) {
      return internal(log, 'manage', e)
    }
  }
}
