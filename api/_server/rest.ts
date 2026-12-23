import { CommandError } from '../../src/schemas/errors.js'
import type { ServerConfig } from './config.js'

/**
 * Minimal PostgREST/GoTrue client over `fetch` (no SDK dependency). Every call is server-side
 * with the service-role key and bounded by a timeout. Transport/HTTP failures surface as a
 * retryable `unavailable` CommandError without echoing response bodies (they may hold internals).
 */

export type FetchLike = (input: string, init?: RequestInit) => Promise<Response>

const TIMEOUT_MS = 8000

const unavailable = () =>
  new CommandError('unavailable', 'The database is temporarily unavailable. Try again shortly.')

/** Legacy service-role keys are JWTs and also go in Authorization; new secret keys only in apikey. */
const isJwt = (key: string) => key.split('.').length === 3

export class RestClient {
  constructor(
    private readonly config: ServerConfig,
    private readonly fetchImpl: FetchLike = fetch,
  ) {}

  private headers(extra: Record<string, string> = {}): Record<string, string> {
    const key = this.config.serviceRoleKey
    return {
      apikey: key,
      ...(isJwt(key) ? { authorization: `Bearer ${key}` } : {}),
      accept: 'application/json',
      ...extra,
    }
  }

  private async send(path: string, init: RequestInit): Promise<Response> {
    try {
      return await this.fetchImpl(`${this.config.supabaseUrl}${path}`, {
        ...init,
        signal: AbortSignal.timeout(TIMEOUT_MS),
      })
    } catch {
      throw unavailable()
    }
  }

  private async request(path: string, init: RequestInit): Promise<unknown> {
    const res = await this.send(path, init)
    if (!res.ok) throw unavailable()
    const text = await res.text()
    return text ? JSON.parse(text) : null
  }

  /** GET /rest/v1/<table>?<query>; returns rows. */
  async select(table: string, query: Record<string, string>): Promise<Record<string, unknown>[]> {
    const qs = new URLSearchParams(query).toString()
    const body = await this.request(`/rest/v1/${table}?${qs}`, {
      method: 'GET',
      headers: this.headers(),
    })
    return Array.isArray(body) ? (body as Record<string, unknown>[]) : []
  }

  /** POST /rest/v1/rpc/<fn> with named arguments. */
  async rpc(fn: string, args: Record<string, unknown>): Promise<unknown> {
    return this.request(`/rest/v1/rpc/${fn}`, {
      method: 'POST',
      headers: this.headers({ 'content-type': 'application/json' }),
      body: JSON.stringify(args),
    })
  }

  /** GoTrue: resolve the user behind an access token (server-side verification). */
  async authUser(accessToken: string): Promise<Record<string, unknown> | null> {
    const res = await this.send('/auth/v1/user', {
      method: 'GET',
      headers: {
        apikey: this.config.serviceRoleKey,
        authorization: `Bearer ${accessToken}`,
        accept: 'application/json',
      },
    })
    if (res.status >= 400 && res.status < 500 && res.status !== 429) return null
    if (!res.ok) throw unavailable()
    const body = (await res.json()) as unknown
    return body && typeof body === 'object' ? (body as Record<string, unknown>) : null
  }
}
