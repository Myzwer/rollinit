/**
 * Server-only configuration. The service-role key never leaves the server: it is read from the
 * function environment, never logged, never returned and never bundled for the browser (this
 * module lives under api/, which the browser build cannot import).
 */

export interface ServerConfig {
  supabaseUrl: string
  serviceRoleKey: string
}

type Env = Record<string, string | undefined>

/** Returns null (fail closed) when the server is not configured or the URL is unsafe. */
export function readServerConfig(env: Env): ServerConfig | null {
  const rawUrl = env.SUPABASE_URL?.trim()
  const serviceRoleKey = env.SUPABASE_SERVICE_ROLE_KEY?.trim()
  if (!rawUrl || !serviceRoleKey) return null
  let url: URL
  try {
    url = new URL(rawUrl)
  } catch {
    return null
  }
  const local = url.hostname === 'localhost' || url.hostname === '127.0.0.1'
  if (url.protocol !== 'https:' && !(local && url.protocol === 'http:')) return null
  return { supabaseUrl: url.origin, serviceRoleKey }
}
