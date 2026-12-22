import { AuthClient } from '@supabase/auth-js'
import { RealtimeClient, type RealtimeChannel } from '@supabase/realtime-js'
import { z } from 'zod'
import { CommandResponse, JoinClaimResponse, JoinLookupResponse } from '@/schemas/commands'
import {
  EncounterSnapshot,
  HealthResponse,
  type ConnectionStatus,
  type RealtimeSignal,
} from '@/schemas/contracts'
import { makeError } from '@/schemas/errors'
import { ExportEnvelopeV1, ImportPlan } from '@/schemas/export'
import { AppSettingsV1 } from '@/schemas/features'
import { CreatureRecordV1, PartyCharacterV1, PreparedEncounterV1 } from '@/schemas/library'
import type { AdapterResult, Adapters, EncounterListItem, Identity, LibraryAdapter } from '../types'
import { createApiClient, type FetchLike } from './http'

/**
 * Production adapters.
 *
 *  - Identity: `@supabase/auth-js` (owner email + password, anonymous guest sessions, automatic
 *    token refresh). Only the public anon key is used in the browser.
 *  - Reads/writes: same-origin /api endpoints with the caller's bearer token. The server decides
 *    the role and returns only what that caller may see.
 *  - Realtime: `@supabase/realtime-js` Postgres Changes as SIGNALS only (RLS limits delivery);
 *    every signal triggers an authorized snapshot refetch, the payload is never used as data.
 * No offline queue, no local combat engine, no reconciliation.
 */

export interface SupabaseAdapterConfig {
  url: string
  anonKey: string
  apiBase?: string
  fetchImpl?: FetchLike
}

const unexpected = <T>(): AdapterResult<T> => ({
  ok: false,
  error: makeError('internal', 'Unexpected server response.'),
})

function parsed<T>(schema: z.ZodType<T>, value: unknown): AdapterResult<T> {
  const r = schema.safeParse(value)
  return r.success ? { ok: true, value: r.data } : unexpected()
}

const EncounterList = z.array(
  z.object({
    id: z.string(),
    name: z.string(),
    status: z.enum(['prepared', 'lobby', 'active', 'paused', 'completed', 'abandoned']),
    updatedAt: z.string(),
    expiresAt: z.string().optional(),
    keep: z.boolean().optional(),
  }),
)
const StartResult = z.object({ encounterId: z.string(), joinCode: z.string().nullable() })
const ReplaceResult = z.object({ encounterId: z.string(), joinCode: z.string() })

export function createSupabaseAdapters(config: SupabaseAdapterConfig): Adapters {
  const auth = new AuthClient({
    url: `${config.url}/auth/v1`,
    headers: { apikey: config.anonKey, authorization: `Bearer ${config.anonKey}` },
    storageKey: 'rollinit-auth',
    persistSession: true,
    autoRefreshToken: true,
    detectSessionInUrl: false,
  })
  const token = async () => (await auth.getSession()).data.session?.access_token ?? null
  const api = createApiClient(token, {
    ...(config.apiBase ? { base: config.apiBase } : {}),
    ...(config.fetchImpl ? { fetchImpl: config.fetchImpl } : {}),
  })

  const identityOf = (user: { id: string; is_anonymous?: boolean } | null | undefined) =>
    user
      ? ({ userId: user.id, kind: user.is_anonymous ? 'guest' : 'owner' } satisfies Identity)
      : null

  /** `{ ok: true, value }` library/manage envelopes. */
  async function op<T>(
    path: string,
    body: unknown,
    schema: z.ZodType<T>,
  ): Promise<AdapterResult<T>> {
    const res = await api.post(path, body)
    return res.ok ? parsed(schema, res.value.value) : res
  }
  const lib = <T>(body: unknown, schema: z.ZodType<T>) => op('library', body, schema)
  const done = async (r: Promise<AdapterResult<unknown>>): Promise<AdapterResult<void>> => {
    const res = await r
    return res.ok ? { ok: true, value: undefined } : res
  }

  const library: LibraryAdapter = {
    listCreatures: () => lib({ op: 'creatures.list' }, z.array(CreatureRecordV1)),
    saveCreature: (input) =>
      lib(
        input.id
          ? {
              op: 'creatures.update',
              id: input.id,
              definition: input.definition,
              ...(input.privateSourceText ? { privateSourceText: input.privateSourceText } : {}),
            }
          : {
              op: 'creatures.import',
              source: input.definition,
              ...(input.privateSourceText ? { privateSourceText: input.privateSourceText } : {}),
            },
        CreatureRecordV1,
      ),
    deleteCreature: (id) => done(lib({ op: 'creatures.delete', id }, z.null())),
    listParty: () => lib({ op: 'party.list' }, z.array(PartyCharacterV1)),
    saveParty: (input) => lib({ op: 'party.save', ...input }, PartyCharacterV1),
    deleteParty: (id) => done(lib({ op: 'party.delete', id }, z.null())),
    async listEncounters() {
      const [prepared, runs] = await Promise.all([
        lib({ op: 'prepared.list' }, z.array(PreparedEncounterV1)),
        op('encounters/manage', { op: 'list' }, EncounterList),
      ])
      if (!prepared.ok) return prepared
      if (!runs.ok) return runs
      const items: EncounterListItem[] = [
        ...prepared.value.map((p) => ({
          id: p.id,
          name: p.name,
          status: 'prepared' as const,
          updatedAt: p.updatedAt,
        })),
        ...runs.value.map((r) => ({
          id: r.id,
          name: r.name,
          status: r.status,
          updatedAt: r.updatedAt,
          ...(r.expiresAt ? { expiresAt: r.expiresAt } : {}),
          ...(r.keep !== undefined ? { keep: r.keep } : {}),
        })),
      ]
      return { ok: true, value: items }
    },
    listPrepared: () => lib({ op: 'prepared.list' }, z.array(PreparedEncounterV1)),
    savePrepared: (encounter) => lib({ op: 'prepared.save', encounter }, PreparedEncounterV1),
    deletePrepared: (id) => done(lib({ op: 'prepared.delete', id }, z.null())),
    // One idempotency key per Start action: a lost response retried here returns the same lobby.
    startEncounter: (preparedEncounterId) =>
      op(
        'encounters/manage',
        { op: 'start', requestId: crypto.randomUUID(), preparedEncounterId },
        StartResult,
      ),
    replaceJoinCode: (encounterId) =>
      op('encounters/manage', { op: 'replace_join_code', encounterId }, ReplaceResult),
    getSettings: () => lib({ op: 'settings.get' }, AppSettingsV1),
    saveSettings: (settings) => lib({ op: 'settings.save', settings }, AppSettingsV1),
    exportAll: () => lib({ op: 'export' }, ExportEnvelopeV1),
    planImport: (envelope, policy) => lib({ op: 'restore.plan', envelope, policy }, ImportPlan),
    applyImport: (envelope, policy) => lib({ op: 'restore.apply', envelope, policy }, ImportPlan),
  }

  return {
    identity: {
      async current() {
        const { data } = await auth.getSession()
        return identityOf(data.session?.user)
      },
      async signInOwner({ email, password }) {
        const { data, error } = await auth.signInWithPassword({ email, password })
        const who = identityOf(data.user)
        if (error || !who) {
          return {
            ok: false,
            error: makeError('unauthenticated', 'Email or password is incorrect.'),
          }
        }
        return { ok: true, value: who }
      },
      async ensureGuest() {
        const existing = identityOf((await auth.getSession()).data.session?.user)
        if (existing) return { ok: true, value: existing }
        const { data, error } = await auth.signInAnonymously()
        const who = identityOf(data.user)
        if (error || !who) {
          return {
            ok: false,
            error: makeError('unavailable', 'Could not start a guest session. Try again.'),
          }
        }
        return { ok: true, value: who }
      },
      async signOut() {
        await auth.signOut()
      },
      async lookupLobby(code) {
        const res = await api.post('join/lookup', { code })
        return res.ok ? parsed(JoinLookupResponse, res.value.result) : res
      },
      async claimSeat(input) {
        const res = await api.post('join/claim', input)
        return res.ok ? parsed(JoinClaimResponse, res.value.result) : res
      },
    },
    commands: {
      async submit(envelope) {
        const res = await api.post('encounters/command', envelope)
        if (!res.ok) return { ok: false, error: res.error }
        const r = CommandResponse.safeParse(res.value)
        return r.success
          ? r.data
          : { ok: false, error: makeError('internal', 'Unexpected server response.') }
      },
    },
    snapshots: {
      async fetch(encounterId) {
        const res = await api.post('encounters/snapshot', { encounterId })
        return res.ok ? parsed(EncounterSnapshot, res.value.value) : res
      },
    },
    realtime: {
      subscribe(encounterId, handlers) {
        return subscribeSignals(config, token, encounterId, handlers.onSignal, handlers.onStatus)
      },
    },
    health: {
      async check() {
        const res = await api.get('health')
        const body = res ? HealthResponse.safeParse(await res.json().catch(() => null)) : null
        if (body?.success) return body.data
        return {
          status: 'unavailable',
          checkedAt: new Date().toISOString(),
          database: 'unknown',
          guidance: 'The server could not be reached. Check the connection and try again.',
        }
      },
    },
    library,
  }
}

const SIGNAL_TABLES: { table: string; scope: RealtimeSignal['scope'] }[] = [
  { table: 'encounter_projections', scope: 'projection' },
  { table: 'encounter_participants', scope: 'seats' },
  { table: 'encounter_creature_intel', scope: 'collab' },
  { table: 'creature_journal_entries', scope: 'collab' },
  { table: 'creature_nickname_events', scope: 'collab' },
  { table: 'encounter_private_notes', scope: 'collab' },
  { table: 'encounter_turn_suggestions', scope: 'collab' },
]

function subscribeSignals(
  config: SupabaseAdapterConfig,
  token: () => Promise<string | null>,
  encounterId: string,
  onSignal: (signal: RealtimeSignal) => void,
  onStatus: (status: ConnectionStatus) => void,
): () => void {
  const client = new RealtimeClient(`${config.url}/realtime/v1`, {
    params: { apikey: config.anonKey },
    accessToken: token,
  })
  let closed = false
  let channel: RealtimeChannel = client.channel(`rollinit:${encounterId}`)
  for (const { table, scope } of SIGNAL_TABLES) {
    channel = channel.on(
      'postgres_changes',
      { event: '*', schema: 'public', table, filter: `encounter_id=eq.${encounterId}` },
      (payload) => {
        const row = (payload.new ?? {}) as { version?: unknown }
        const version = scope === 'projection' && typeof row.version === 'number' ? row.version : 0
        // Projection signals carry the committed version; an unknown version forces a refetch.
        onSignal({
          encounterId,
          scope,
          version: scope === 'projection' && version === 0 ? 1_000_000_000 : version,
        })
      },
    )
  }
  const report = () => {
    if (closed) return
    if (typeof navigator !== 'undefined' && navigator.onLine === false) onStatus('offline')
  }
  onStatus('connecting')
  channel.subscribe((status) => {
    if (closed) return
    if (status === 'SUBSCRIBED') onStatus('live')
    else onStatus(navigator.onLine === false ? 'offline' : 'reconnecting')
  })
  const onOffline = () => report()
  const onOnline = () => {
    if (!closed) onStatus('reconnecting')
  }
  window.addEventListener('offline', onOffline)
  window.addEventListener('online', onOnline)
  return () => {
    closed = true
    window.removeEventListener('offline', onOffline)
    window.removeEventListener('online', onOnline)
    void client.removeChannel(channel)
    void client.disconnect()
  }
}
