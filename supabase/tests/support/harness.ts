import { createHash, randomUUID } from 'node:crypto'
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import EmbeddedPostgres from 'embedded-postgres'
import pg from 'pg'
import { buildProjections } from '../../../src/domain/projection'
import { skirmishLobby } from '../../../src/fixtures/states'
import { generateJoinCode } from '../../../src/schemas/join-code'
import { hashJoinCode } from '../../../api/join/_join'
import type { LiveStateV1 } from '../../../src/schemas/live-state'

/**
 * Real PostgreSQL 17 (embedded-postgres, local temp dir, no Docker, no hosted service) with a
 * Supabase-compatible role/auth stub, migrated from supabase/migrations. Each test file gets its
 * own throw-away cluster. NOTHING here touches a hosted project.
 */

const here = fileURLToPath(new URL('.', import.meta.url))
const MIGRATIONS_DIR = join(here, '../../migrations')

async function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const srv = createServer()
    srv.listen(0, '127.0.0.1', () => {
      const addr = srv.address()
      const port = typeof addr === 'object' && addr ? addr.port : 0
      srv.close(() => resolve(port))
    })
    srv.on('error', reject)
  })
}

export type Role = 'anon' | 'authenticated' | 'service_role'

export interface TestDb {
  /** Superuser pool for seeding/inspection only. */
  admin: pg.Pool
  /** Run as service_role (trusted server), session-level. */
  svc<T>(fn: (c: pg.PoolClient) => Promise<T>): Promise<T>
  /** Run ONE transaction as a Supabase-style role with JWT claims (PostgREST emulation). */
  as<T>(role: Role, uid: string | null, fn: (c: pg.PoolClient) => Promise<T>): Promise<T>
  /** Call a public RPC as service_role and parse the jsonb result. */
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  rpc(name: string, args: unknown[]): Promise<any>
  newUser(opts?: { anonymous?: boolean }): Promise<string>
  stop(): Promise<void>
}

export async function startTestDb(): Promise<TestDb> {
  const dir = mkdtempSync(join(tmpdir(), 'rollinit-pg-'))
  const port = await freePort()
  const server = new EmbeddedPostgres({
    databaseDir: dir,
    user: 'postgres',
    password: 'postgres',
    port,
    persistent: false,
    onLog: () => {},
    onError: () => {},
  })
  await server.initialise()
  await server.start()
  await server.createDatabase('rollinit_test')

  const admin = new pg.Pool({
    host: '127.0.0.1',
    port,
    user: 'postgres',
    password: 'postgres',
    database: 'rollinit_test',
    max: 6,
  })

  const stub = readFileSync(join(here, 'supabase-stub.sql'), 'utf8')
  await admin.query(stub)
  const files = readdirSync(MIGRATIONS_DIR)
    .filter((f) => f.endsWith('.sql'))
    .sort()
  for (const f of files) {
    try {
      await admin.query(readFileSync(join(MIGRATIONS_DIR, f), 'utf8'))
    } catch (e) {
      throw new Error(`Migration ${f} failed: ${(e as Error).message}`, { cause: e })
    }
  }

  const db: TestDb = {
    admin,
    async svc(fn) {
      const c = await admin.connect()
      try {
        await c.query('set role service_role')
        return await fn(c)
      } finally {
        await c.query('reset role').catch(() => {})
        c.release()
      }
    },
    async as(role, uid, fn) {
      const c = await admin.connect()
      try {
        await c.query('begin')
        await c.query(`set local role ${role}`)
        await c.query(`select set_config('request.jwt.claims', $1, true)`, [
          JSON.stringify(uid ? { sub: uid, role } : { role }),
        ])
        const out = await fn(c)
        await c.query('rollback')
        return out
      } catch (e) {
        await c.query('rollback').catch(() => {})
        throw e
      } finally {
        c.release()
      }
    },
    async rpc(name, args) {
      return db.svc(async (c) => {
        const placeholders = args.map((_, i) => `$${i + 1}`).join(', ')
        const res = await c.query(
          `select public.${name}(${placeholders}) as r`,
          args.map(normalizeArg),
        )
        return res.rows[0].r
      })
    },
    async newUser(opts = {}) {
      const id = randomUUID()
      await admin.query('insert into auth.users (id, email, is_anonymous) values ($1, $2, $3)', [
        id,
        opts.anonymous ? null : `${id}@example.test`,
        opts.anonymous ?? false,
      ])
      return id
    },
    async stop() {
      await admin.end().catch(() => {})
      await server.stop().catch(() => {})
      rmSync(dir, { recursive: true, force: true })
    },
  }
  return db
}

/** jsonb arguments must be sent as JSON text; everything else passes through. */
function normalizeArg(v: unknown): unknown {
  if (v !== null && typeof v === 'object' && !(v instanceof Date)) return JSON.stringify(v)
  return v
}

export const sha256 = (s: string) => createHash('sha256').update(s).digest('hex')

// ---- seeding helpers ------------------------------------------------------------------------------

export interface SeededEncounter {
  encounterId: string
  ownerId: string
  code: string
  codeHash: string
  state: LiveStateV1
}

/**
 * Re-key a fixture state onto a fresh encounter id and fresh participant ids so tests never
 * collide (participant ids are primary keys). All references are rewritten consistently.
 */
export function rekey(state: LiveStateV1): LiveStateV1 {
  let text = JSON.stringify(state)
  const swap = (from: string) => {
    text = text.split(from).join(randomUUID())
  }
  swap(state.encounterId)
  for (const p of state.participants) swap(p.id)
  return JSON.parse(text) as LiveStateV1
}

export function freshLobbyState(): LiveStateV1 {
  return rekey(skirmishLobby)
}

export async function makeOwner(db: TestDb): Promise<string> {
  const ownerId = await db.newUser()
  await db.admin.query(
    'insert into public.app_owner (user_id) values ($1) on conflict do nothing',
    [ownerId],
  )
  return ownerId
}

/** Create a lobby through the privileged RPC exactly as the server would. */
export async function seedLobby(db: TestDb, ownerId: string): Promise<SeededEncounter> {
  const state = freshLobbyState()
  const code = generateJoinCode()
  const codeHash = hashJoinCode(code)
  const proj = buildProjections(state, 1)
  const projections = [
    { audience: 'public', projection: proj.public },
    ...proj.seats.map((s) => ({ audience: s.participantId, projection: s })),
  ]
  const res = await db.rpc('create_encounter', [
    ownerId,
    null,
    state,
    state.participants,
    codeHash,
    new Date(Date.now() + 3600_000).toISOString(),
    projections,
  ])
  if (!res.ok) throw new Error(`create_encounter failed: ${JSON.stringify(res)}`)
  return { encounterId: state.encounterId, ownerId, code, codeHash, state }
}

/**
 * Seed an encounter whose live state is an arbitrary (rekeyed) fixture: create a lobby through the
 * privileged RPC, then force the state/status/version as the database superuser (test setup only).
 */
export async function seedState(
  db: TestDb,
  ownerId: string,
  template: LiveStateV1,
  version = 2,
): Promise<SeededEncounter> {
  const state = rekey(template)
  const lobby = { ...structuredClone(state), status: 'lobby' as const, round: 0, turn: null }
  const code = generateJoinCode()
  const codeHash = hashJoinCode(code)
  const p1 = buildProjections(lobby as LiveStateV1, 1)
  const res = await db.rpc('create_encounter', [
    ownerId,
    null,
    lobby,
    lobby.participants,
    codeHash,
    new Date(Date.now() + 3600_000).toISOString(),
    [
      { audience: 'public', projection: p1.public },
      ...p1.seats.map((s) => ({ audience: s.participantId, projection: s })),
    ],
  ])
  if (!res.ok) throw new Error(`create_encounter failed: ${JSON.stringify(res)}`)
  await db.admin.query(
    'update public.encounters set state = $2, status = $3, version = $4 where id = $1',
    [state.encounterId, JSON.stringify(state), state.status, version],
  )
  const p = buildProjections(state, version)
  const docs = [
    { audience: 'public', projection: p.public },
    ...p.seats.map((s) => ({ audience: s.participantId, projection: s })),
  ]
  for (const d of docs) {
    await db.admin.query(
      'update public.encounter_projections set version = $3, projection = $4 where encounter_id = $1 and audience = $2',
      [state.encounterId, d.audience, version, JSON.stringify(d.projection)],
    )
  }
  return { encounterId: state.encounterId, ownerId, code, codeHash, state }
}

/** A brand-new anonymous user claims a seat through the privileged join RPC. */
export async function claimAs(
  db: TestDb,
  seeded: SeededEncounter,
  participantId: string,
): Promise<string> {
  const userId = await db.newUser({ anonymous: true })
  const res = await db.rpc('claim_seat', [
    userId,
    seeded.encounterId,
    seeded.codeHash,
    participantId,
  ])
  if (!res.ok) throw new Error(`claim_seat failed: ${JSON.stringify(res)}`)
  return userId
}
