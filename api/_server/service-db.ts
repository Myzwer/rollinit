/**
 * The ONE privileged data-access port every server store uses (service role; never reachable
 * from the browser). Production: `RestClient` (PostgREST over fetch with the service-role key).
 * Tests: a thin node-postgres adapter running as `service_role` against the real migrations.
 *
 * Only two operations exist so both implementations stay identical in behavior:
 *  - `select(table, query)`: PostgREST read with a small filter subset (`eq.`, `is.null`,
 *    `in.(...)`, `select`, `order`, `limit`). Timestamps come back as ISO strings.
 *  - `rpc(fn, namedArgs)`: call a SECURITY DEFINER function with named `p_*` arguments.
 */
export interface ServiceDb {
  select(table: string, query: Record<string, string>): Promise<Record<string, unknown>[]>
  rpc(fn: string, args: Record<string, unknown>): Promise<unknown>
}

/** PostgREST filter value builders (values are URL-encoded by the transport). */
export const eq = (v: string): string => `eq.${v}`
export const isNull = 'is.null'
export const inList = (values: readonly string[]): string =>
  `in.(${values.map((v) => `"${v.replace(/["\\]/g, '')}"`).join(',')})`

/** Database timestamps (PostgREST `+00:00` or driver output) as contract ISO strings (`Z`). */
export function iso(value: unknown): string {
  const d = new Date(String(value))
  if (Number.isNaN(d.getTime())) throw new Error('Invalid stored timestamp.')
  return d.toISOString()
}
