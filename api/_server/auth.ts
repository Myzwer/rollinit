import { Uuid } from '../../src/schemas/common.js'
import type { AuthVerifier, VerifiedIdentity } from '../_lib/ports.js'
import type { RestClient } from './rest.js'

const BEARER = /^Bearer\s+([A-Za-z0-9._~+/-]+=*)$/

/**
 * Verifies the Supabase access token with the auth server on every request (no local JWT
 * secret, no trust in client-decoded claims). Missing/invalid/expired tokens yield null.
 */
export class SupabaseAuthVerifier implements AuthVerifier {
  constructor(private readonly rest: RestClient) {}

  async verify(request: Request): Promise<VerifiedIdentity | null> {
    const header = request.headers.get('authorization') ?? ''
    const token = BEARER.exec(header.trim())?.[1]
    if (!token || token.length > 8192) return null
    const user = await this.rest.authUser(token)
    const id = Uuid.safeParse(user?.id)
    if (!id.success) return null
    return { userId: id.data, isAnonymous: user?.is_anonymous === true }
  }
}
