import { randomBytes, randomUUID } from 'node:crypto'
import { readServerConfig } from './config'
import { SupabaseAuthVerifier } from './auth'
import { createEngineCommandHandler } from './command-handler'
import { RestClient, type FetchLike } from './rest'
import { RestEncounterStore } from './rest-store'

/** Random, non-sequential 16-char url-safe public id (96 bits). */
export const newPublicId = (): string => randomBytes(12).toString('base64url')

type Env = Record<string, string | undefined>

/** Production services from server-only env, or null when unconfigured (routes fail closed). */
export function createServices(env: Env, fetchImpl?: FetchLike) {
  const config = readServerConfig(env)
  if (!config) return null
  const rest = new RestClient(config, fetchImpl)
  const store = new RestEncounterStore(rest)
  return {
    store,
    commandHandler: createEngineCommandHandler({
      store,
      auth: new SupabaseAuthVerifier(rest),
      library: store,
      now: () => new Date().toISOString(),
      newId: randomUUID,
      newPublicId,
      log: (m) => console.error(m),
    }),
  }
}
