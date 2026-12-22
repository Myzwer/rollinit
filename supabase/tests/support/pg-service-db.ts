import type { ServiceDb } from '../../../api/_server/service-db'
import type { TestDb } from './harness'

/**
 * TEST-ONLY ServiceDb over the embedded Postgres, executing as `service_role` exactly like the
 * production PostgREST client does with the service-role key. Implements the same small subset
 * of PostgREST semantics the stores use (eq / is.null / in filters, select, order, limit) and
 * named-argument RPC calls. Identifiers are validated; values are always bound parameters.
 * Rows round-trip through JSON so timestamps arrive as strings, as they do over HTTP.
 */

const IDENT = /^[a-z_][a-z0-9_]*$/

function ident(name: string): string {
  if (!IDENT.test(name)) throw new Error(`Unsupported identifier: ${name}`)
  return `"${name}"`
}

function columns(select: string | undefined): string {
  if (!select || select === '*') return '*'
  return select
    .split(',')
    .map((c) => ident(c.trim()))
    .join(', ')
}

function parseIn(value: string): string[] {
  const m = /^\((.*)\)$/.exec(value)
  if (!m) throw new Error('Unsupported in-filter.')
  if (m[1] === '') return []
  return m[1]!.split(',').map((v) => v.trim().replace(/^"(.*)"$/, '$1'))
}

const asParam = (v: unknown) =>
  v !== null && typeof v === 'object' && !(v instanceof Date) ? JSON.stringify(v) : v

export class PgServiceDb implements ServiceDb {
  /** Every call made, for assertions about what the server read. */
  readonly calls: { kind: 'select' | 'rpc'; name: string }[] = []

  constructor(private readonly db: TestDb) {}

  async select(table: string, query: Record<string, string>): Promise<Record<string, unknown>[]> {
    this.calls.push({ kind: 'select', name: table })
    const where: string[] = []
    const params: unknown[] = []
    let order = ''
    let limit = ''
    for (const [key, raw] of Object.entries(query)) {
      if (key === 'select') continue
      if (key === 'order') {
        const [col, dir] = raw.split('.')
        order = ` order by ${ident(col!)} ${dir === 'desc' ? 'desc' : 'asc'}`
        continue
      }
      if (key === 'limit') {
        limit = ` limit ${Math.max(0, Math.min(10000, Number.parseInt(raw, 10) || 0))}`
        continue
      }
      const col = ident(key)
      if (raw === 'is.null') where.push(`${col} is null`)
      else if (raw.startsWith('eq.')) {
        params.push(raw.slice(3))
        where.push(`${col}::text = $${params.length}`)
      } else if (raw.startsWith('in.')) {
        params.push(parseIn(raw.slice(3)))
        where.push(`${col}::text = any($${params.length}::text[])`)
      } else throw new Error(`Unsupported filter: ${raw}`)
    }
    const sql = `select ${columns(query.select)} from public.${ident(table)}${
      where.length ? ` where ${where.join(' and ')}` : ''
    }${order}${limit}`
    const res = await this.db.svc((c) => c.query(sql, params))
    return JSON.parse(JSON.stringify(res.rows)) as Record<string, unknown>[]
  }

  async rpc(fn: string, args: Record<string, unknown>): Promise<unknown> {
    this.calls.push({ kind: 'rpc', name: fn })
    const names = Object.keys(args)
    const named = names.map((n, i) => `${ident(n)} => $${i + 1}`).join(', ')
    const res = await this.db.svc((c) =>
      c.query(
        `select public.${ident(fn)}(${named}) as r`,
        names.map((n) => asParam(args[n])),
      ),
    )
    return JSON.parse(JSON.stringify(res.rows[0]?.r ?? null)) as unknown
  }
}
