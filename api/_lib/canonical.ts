import { createHash } from 'node:crypto'

/** Deterministic JSON (sorted keys) so equal payloads always hash equally. */
export function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value) ?? 'null'
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`
  const obj = value as Record<string, unknown>
  const keys = Object.keys(obj)
    .filter((k) => obj[k] !== undefined)
    .sort()
  return `{${keys.map((k) => `${JSON.stringify(k)}:${canonicalJson(obj[k])}`).join(',')}}`
}

export const sha256Hex = (text: string): string => createHash('sha256').update(text).digest('hex')

/** Hash of the validated command body: stored in the receipt to detect command-id reuse. */
export const payloadHash = (command: unknown): string => sha256Hex(canonicalJson(command))
