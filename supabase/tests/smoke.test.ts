import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { ENCOUNTER_STATUSES, LIFECYCLE_TRANSITIONS } from '../../src/schemas/common'
import { makeOwner, seedLobby, startTestDb, type TestDb } from './support/harness'

let db: TestDb
beforeAll(async () => {
  db = await startTestDb()
})
afterAll(async () => {
  await db?.stop()
})

describe('migrations apply on real Postgres and the privileged create path works', () => {
  it('reports the server version and creates a lobby with projections', async () => {
    const v = await db.admin.query('show server_version')
    expect(String(v.rows[0].server_version)).toMatch(/^17\./)
    const owner = await makeOwner(db)
    const seeded = await seedLobby(db, owner)
    const rows = await db.admin.query(
      'select audience, version from public.encounter_projections where encounter_id = $1 order by audience',
      [seeded.encounterId],
    )
    expect(rows.rows.length).toBe(4) // public + three seats
    expect(rows.rows.every((r) => Number(r.version) === 1)).toBe(true)
  })

  it('SQL lifecycle transitions match the TypeScript contract exactly', async () => {
    for (const from of ENCOUNTER_STATUSES) {
      for (const to of ENCOUNTER_STATUSES) {
        const r = await db.admin.query('select app_private.lifecycle_allowed($1, $2) as ok', [
          from,
          to,
        ])
        expect(r.rows[0].ok, `${from}->${to}`).toBe(LIFECYCLE_TRANSITIONS[from].includes(to))
      }
    }
  })
})
