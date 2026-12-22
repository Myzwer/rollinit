/**
 * Key-order-independent JSON, so a definition that round-tripped through JSONB (which reorders
 * object keys) still compares equal to the original.
 */
export function canonicalJson(value: unknown): string {
  return JSON.stringify(sortKeys(value))
}

/**
 * Deep copy of plain JSON data. Unlike structuredClone it accepts Vue reactive proxies, which is
 * what views hand to the builder.
 */
export function cloneData<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T
}

function sortKeys(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(sortKeys)
  if (value && typeof value === 'object') {
    return Object.fromEntries(
      Object.keys(value as Record<string, unknown>)
        .sort()
        .map((k) => [k, sortKeys((value as Record<string, unknown>)[k])]),
    )
  }
  return value
}
