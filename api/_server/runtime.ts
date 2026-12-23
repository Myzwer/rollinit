import { randomBytes, randomUUID } from 'node:crypto'
import { createHealthHandler } from '../_lib/handlers.js'
import type { AuthVerifier } from '../_lib/ports.js'
import { createJoinHandlers } from '../join/_handler.js'
import { createLibraryHandler } from '../library/_handler.js'
import { SupabaseAuthVerifier } from './auth.js'
import { createCommandHandler } from './command-handler.js'
import { readServerConfig } from './config.js'
import { ServiceEncounterStore } from './encounter-store.js'
import { createManageHandler, createSnapshotHandler } from './handlers.js'
import { ServiceLibraryStore } from './library-store.js'
import { RestClient, type FetchLike } from './rest.js'
import { ServiceCollabStore, ServiceJoinStore } from './row-stores.js'
import type { ServiceDb } from './service-db.js'
import { SnapshotService } from './snapshot.js'

/** Random, non-sequential 16-char url-safe public id (96 bits). */
export const newPublicId = (): string => randomBytes(12).toString('base64url')

type Env = Record<string, string | undefined>

export interface ServiceOptions {
  now?: () => string
  newId?: () => string
  newPublicId?: () => string
  newJoinCode?: () => string
  maxCasAttempts?: number
  log?: (message: string) => void
}

/**
 * Every endpoint handler over ONE privileged ServiceDb and ONE AuthVerifier. Production passes
 * the PostgREST RestClient + Supabase token verification; the integration tests pass a
 * node-postgres ServiceDb (service_role) + a token-map verifier, so the code under test is the
 * same code that serves requests.
 */
export function buildServices(db: ServiceDb, auth: AuthVerifier, opts: ServiceOptions = {}) {
  const now = opts.now ?? (() => new Date().toISOString())
  const newId = opts.newId ?? randomUUID
  const publicId = opts.newPublicId ?? newPublicId
  const log = opts.log
  const store = new ServiceEncounterStore(db, () => Date.parse(now()))
  const library = new ServiceLibraryStore(db)
  const collab = new ServiceCollabStore(db, () => Date.parse(now()))
  const join = createJoinHandlers(new ServiceJoinStore(db), auth)
  return {
    store,
    libraryStore: library,
    command: createCommandHandler({
      db,
      store,
      collab,
      auth,
      now,
      newId,
      newPublicId: publicId,
      ...(opts.maxCasAttempts ? { maxCasAttempts: opts.maxCasAttempts } : {}),
      ...(log ? { log } : {}),
    }),
    snapshot: createSnapshotHandler(new SnapshotService(db, store), auth, log),
    manage: createManageHandler(
      {
        db,
        library,
        now,
        newId,
        newPublicId: publicId,
        ...(opts.newJoinCode ? { newJoinCode: opts.newJoinCode } : {}),
      },
      auth,
      (id) => store.isOwner(id),
      log,
    ),
    library: createLibraryHandler({ store: library, now, newId }, auth),
    joinLookup: join.lookup,
    joinClaim: join.claim,
    health: createHealthHandler(() => store.ping()),
  }
}

export type Services = ReturnType<typeof buildServices>

/** Production services from server-only env, or null when unconfigured (routes fail closed). */
export function createServices(env: Env, fetchImpl?: FetchLike): Services | null {
  const config = readServerConfig(env)
  if (!config) return null
  const rest = new RestClient(config, fetchImpl)
  return buildServices(rest, new SupabaseAuthVerifier(rest), { log: (m) => console.error(m) })
}

/** Route helper: run a handler from configured services or fail closed with `unavailable`. */
export async function withServices(
  request: Request,
  pick: (s: Services) => (request: Request) => Promise<Response>,
  unconfigured: () => Response,
): Promise<Response> {
  const services = createServices(process.env)
  if (!services) return unconfigured()
  return pick(services)(request)
}
