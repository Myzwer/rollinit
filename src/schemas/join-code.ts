import { z } from 'zod'

/**
 * Join codes: one normalization rule for generation, display, lookup and claim. Codes use an
 * unambiguous alphabet (no I, L, O, U, 0, 1), are generated as 12 characters (about 59 bits)
 * and shown grouped as XXXX-XXXX-XXXX. Players may type them in any case, with or without
 * spaces/hyphens. The server stores and compares only SHA-256(normalizeJoinCode(code)).
 */

export const JOIN_CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTVWXYZ23456789'
export const JOIN_CODE_LENGTH = 12

/** Uppercase and drop whitespace/hyphens. Pure; does not validate. */
export function normalizeJoinCode(input: string): string {
  return input.toUpperCase().replace(/[\s-]+/g, '')
}

/** Display grouping for a (normalized) code: ABCD-EFGH-JKMN. */
export function formatJoinCode(code: string): string {
  return (normalizeJoinCode(code).match(/.{1,4}/g) ?? []).join('-')
}

/** Accepts any spacing/case; yields the normalized code. */
export const JoinCode = z
  .string()
  .max(64)
  .transform(normalizeJoinCode)
  .pipe(z.string().regex(/^[A-Z0-9]{8,32}$/, 'Invalid join code.'))

/** Uniform, unbiased code from a CSPRNG (`crypto.getRandomValues`, browser and Node). */
export function generateJoinCode(
  random: (bytes: Uint8Array<ArrayBuffer>) => Uint8Array = (b) => crypto.getRandomValues(b),
): string {
  const n = JOIN_CODE_ALPHABET.length
  const limit = 256 - (256 % n)
  let out = ''
  while (out.length < JOIN_CODE_LENGTH) {
    for (const byte of random(new Uint8Array(JOIN_CODE_LENGTH * 2))) {
      if (byte < limit && out.length < JOIN_CODE_LENGTH) out += JOIN_CODE_ALPHABET[byte % n]
    }
  }
  return out
}
