import { ApiError, makeError } from '@/schemas/errors'
import type { AdapterResult } from '../types'

/**
 * Same-origin JSON calls to the server endpoints under /api. The bearer token is the caller's
 * own Supabase session (owner or anonymous guest); the server re-verifies it on every request.
 * Expected failures are returned as values; nothing here logs request or response bodies.
 */

export type TokenSource = () => Promise<string | null>
export type FetchLike = (input: string, init?: RequestInit) => Promise<Response>

const TIMEOUT_MS = 12_000

const offline = () =>
  makeError('unavailable', 'Could not reach the server. Check the connection and try again.')

export interface ApiClient {
  /** POST a JSON body; returns the parsed JSON (ok or error envelope) or an ApiError. */
  post(path: string, body: unknown): Promise<AdapterResult<Record<string, unknown>>>
  get(path: string): Promise<Response | null>
}

export function createApiClient(
  token: TokenSource,
  opts: { base?: string; fetchImpl?: FetchLike } = {},
): ApiClient {
  const base = opts.base ?? '/api'
  const doFetch: FetchLike = opts.fetchImpl ?? ((input, init) => fetch(input, init))

  async function post(
    path: string,
    body: unknown,
  ): Promise<AdapterResult<Record<string, unknown>>> {
    const t = await token()
    let res: Response
    try {
      res = await doFetch(`${base}/${path}`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          ...(t ? { authorization: `Bearer ${t}` } : {}),
        },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(TIMEOUT_MS),
      })
    } catch {
      return { ok: false, error: offline() }
    }
    let parsed: unknown
    try {
      parsed = await res.json()
    } catch {
      return {
        ok: false,
        error: res.status >= 500 ? offline() : makeError('internal', 'Unexpected server response.'),
      }
    }
    const envelope = parsed as { ok?: unknown; error?: unknown } | null
    if (envelope?.ok === true) return { ok: true, value: parsed as Record<string, unknown> }
    const error = ApiError.safeParse(envelope?.error)
    return {
      ok: false,
      error: error.success ? error.data : makeError('internal', 'Unexpected server response.'),
    }
  }

  async function get(path: string): Promise<Response | null> {
    try {
      return await doFetch(`${base}/${path}`, { signal: AbortSignal.timeout(TIMEOUT_MS) })
    } catch {
      return null
    }
  }

  return { post, get }
}
