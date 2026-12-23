import type { SupportedStorage } from '@supabase/auth-js'
import type { WebSocketLike, WebSocketLikeConstructor } from '@supabase/realtime-js'
import { describe, expect, it } from 'vitest'
import type { ConnectionStatus, RealtimeSignal } from '@/schemas/contracts'
import { createSupabaseAdapters } from './index'

function memoryStorage(): SupportedStorage {
  const map = new Map<string, string>()
  return {
    getItem: (key) => map.get(key) ?? null,
    setItem: (key, value) => {
      map.set(key, value)
    },
    removeItem: (key) => {
      map.delete(key)
    },
  }
}

function base64Url(value: string): string {
  return btoa(value).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '')
}

function makeFakeJwt(sub: string, isAnonymous: boolean): string {
  const header = base64Url(JSON.stringify({ alg: 'HS256', typ: 'JWT' }))
  const payload = base64Url(
    JSON.stringify({
      sub,
      role: 'authenticated',
      is_anonymous: isAnonymous,
      exp: Math.floor(Date.now() / 1000) + 3600,
    }),
  )
  return `${header}.${payload}.signature`
}

interface FakeSocketRecord {
  url: string
  joins: Array<{ topic: string; payload: Record<string, unknown> }>
  closed: boolean
  emitChange: (table: string, newRow: Record<string, unknown>) => void
  failChannel: (topic: string) => void
}

function createFakeRealtimeTransport() {
  const sockets: FakeSocketRecord[] = []

  class FakeWebSocket implements WebSocketLike {
    static readonly CONNECTING = 0
    static readonly OPEN = 1
    static readonly CLOSING = 2
    static readonly CLOSED = 3

    readonly CONNECTING = 0
    readonly OPEN = 1
    readonly CLOSING = 2
    readonly CLOSED = 3

    binaryType: BinaryType = 'arraybuffer'
    bufferedAmount = 0
    extensions = ''
    protocol = ''
    readyState: number = FakeWebSocket.CONNECTING
    url: string

    onopen: ((this: WebSocketLike, ev: Event) => unknown) | null = null
    onclose: ((this: WebSocketLike, ev: CloseEvent) => unknown) | null = null
    onerror: ((this: WebSocketLike, ev: Event) => unknown) | null = null
    onmessage: ((this: WebSocketLike, ev: MessageEvent) => unknown) | null = null

    private bindings: Array<{ id: number; table: string }> = []
    private joinedTopic = ''
    private record: FakeSocketRecord

    constructor(address: string | URL) {
      this.url = String(address)
      this.record = {
        url: this.url,
        joins: [],
        closed: false,
        emitChange: (table, newRow) => {
          const match = this.bindings.find((b) => b.table === table)
          if (!match || this.readyState !== FakeWebSocket.OPEN) return
          const frame = [
            null,
            null,
            this.joinedTopic,
            'postgres_changes',
            {
              ids: [match.id],
              data: {
                schema: 'public',
                table,
                commit_timestamp: '2026-12-22T20:00:00Z',
                type: 'UPDATE',
                columns: [
                  { name: 'encounter_id', type: 'uuid' },
                  { name: 'version', type: 'int4' },
                ],
                record: newRow,
                old_record: {},
                errors: null,
              },
            },
          ]
          this.onmessage?.(new MessageEvent('message', { data: JSON.stringify(frame) }))
        },
        failChannel: (topic) => {
          const frame = [null, null, topic, 'phx_error', {}]
          this.onmessage?.(new MessageEvent('message', { data: JSON.stringify(frame) }))
        },
      }
      sockets.push(this.record)
      queueMicrotask(() => {
        if (this.record.closed) return
        this.readyState = FakeWebSocket.OPEN
        this.onopen?.(new Event('open'))
      })
    }

    send(data: string | ArrayBufferLike | Blob | ArrayBufferView): void {
      if (typeof data !== 'string') return
      const [joinRef, ref, topic, event, payload] = JSON.parse(data) as [
        string | null,
        string | null,
        string,
        string,
        Record<string, unknown>,
      ]
      if (event === 'phx_join') {
        this.joinedTopic = topic
        this.record.joins.push({ topic, payload })
        const cfg = (payload.config ?? {}) as {
          postgres_changes?: Array<{
            event: string
            schema: string
            table: string
            filter?: string
          }>
        }
        const changes = (cfg.postgres_changes ?? []).map((f, idx) => ({ ...f, id: idx + 1 }))
        this.bindings = changes.map((c) => ({ id: c.id, table: c.table }))
        queueMicrotask(() => {
          if (this.record.closed) return
          const reply = [
            joinRef,
            ref,
            topic,
            'phx_reply',
            { status: 'ok', response: { postgres_changes: changes } },
          ]
          this.onmessage?.(new MessageEvent('message', { data: JSON.stringify(reply) }))
        })
      } else if (event === 'heartbeat') {
        queueMicrotask(() => {
          if (this.record.closed) return
          const reply = [null, ref, 'phoenix', 'phx_reply', { status: 'ok', response: {} }]
          this.onmessage?.(new MessageEvent('message', { data: JSON.stringify(reply) }))
        })
      }
    }

    close(code = 1000, reason = ''): void {
      this.record.closed = true
      this.readyState = FakeWebSocket.CLOSED
      this.onclose?.(new CloseEvent('close', { code, reason }))
    }

    addEventListener(): void {}
    removeEventListener(): void {}
    dispatchEvent(): boolean {
      return true
    }
  }

  return {
    transport: FakeWebSocket as unknown as WebSocketLikeConstructor,
    sockets,
  }
}

const waitFor = async (predicate: () => boolean, timeoutMs = 1000) => {
  const deadline = Date.now() + timeoutMs
  while (!predicate()) {
    if (Date.now() > deadline) throw new Error('Timed out waiting for condition')
    await new Promise((r) => setTimeout(r, 10))
  }
}

describe('Supabase production browser adapters', () => {
  it('sends publishable key only as apikey and never duplicates Authorization headers on Auth calls', async () => {
    const publishableKey = 'sb_publishable_lorem_ipsum_placeholder'
    const ownerJwt = makeFakeJwt('00000000-0000-4000-8000-000000000001', false)
    const seenAuthCalls: Array<{ url: string; headers: Record<string, string> }> = []

    const adapters = createSupabaseAdapters({
      url: 'https://lorem-project.supabase.example',
      anonKey: publishableKey,
      storage: memoryStorage(),
      storageKey: 'rollinit-auth-test-1',
      fetchImpl: async (input, init) => {
        const headers = Object.fromEntries(new Headers(init?.headers).entries())
        seenAuthCalls.push({ url: String(input), headers })
        const url = new URL(String(input))
        if (url.pathname.endsWith('/token')) {
          return new Response(
            JSON.stringify({
              access_token: ownerJwt,
              token_type: 'bearer',
              expires_in: 3600,
              refresh_token: 'refresh-placeholder',
              user: {
                id: '00000000-0000-4000-8000-000000000001',
                aud: 'authenticated',
                role: 'authenticated',
                email: 'john.lastname@example.test',
                is_anonymous: false,
              },
            }),
            { status: 200, headers: { 'content-type': 'application/json' } },
          )
        }
        if (url.pathname.endsWith('/logout')) {
          return new Response(null, { status: 204 })
        }
        return new Response('{}', { status: 200 })
      },
    })

    const signedIn = await adapters.identity.signInOwner({
      email: 'john.lastname@example.test',
      password: 'placeholder-password-123',
    })
    expect(signedIn).toEqual({
      ok: true,
      value: { userId: '00000000-0000-4000-8000-000000000001', kind: 'owner' },
    })

    const tokenCall = seenAuthCalls.find((c) => c.url.includes('/token'))!
    expect(tokenCall.headers.apikey).toBe(publishableKey)
    expect(tokenCall.headers.authorization).toBeUndefined()

    await adapters.identity.signOut()
    const logoutCall = seenAuthCalls.find((c) => c.url.includes('/logout'))!
    expect(logoutCall.headers.apikey).toBe(publishableKey)
    // Must be a single clean Bearer JWT, never comma-merged with the publishable key.
    expect(logoutCall.headers.authorization).toBe(`Bearer ${ownerJwt}`)
  })

  it('attaches the authenticated JWT before phx_join and recovers cleanly across offline/online and channel errors', async () => {
    const guestJwt = makeFakeJwt('00000000-0000-4000-8000-000000000011', true)
    const { transport, sockets } = createFakeRealtimeTransport()
    const encounterId = '00000000-0000-4000-8000-000000000099'

    const adapters = createSupabaseAdapters({
      url: 'https://lorem-project.supabase.example',
      anonKey: 'sb_publishable_lorem_ipsum_placeholder',
      storage: memoryStorage(),
      storageKey: 'rollinit-auth-test-2',
      realtimeTransport: transport,
      reconnectDelayMs: 15,
      fetchImpl: async (input) => {
        const url = new URL(String(input))
        if (url.pathname.endsWith('/signup')) {
          return new Response(
            JSON.stringify({
              access_token: guestJwt,
              token_type: 'bearer',
              expires_in: 3600,
              refresh_token: 'guest-refresh-placeholder',
              user: {
                id: '00000000-0000-4000-8000-000000000011',
                aud: 'authenticated',
                role: 'authenticated',
                is_anonymous: true,
              },
            }),
            { status: 200, headers: { 'content-type': 'application/json' } },
          )
        }
        return new Response('{}', { status: 200 })
      },
    })

    const guest = await adapters.identity.ensureGuest()
    expect(guest).toEqual({
      ok: true,
      value: { userId: '00000000-0000-4000-8000-000000000011', kind: 'guest' },
    })

    const statuses: ConnectionStatus[] = []
    const signals: RealtimeSignal[] = []
    const unsub = adapters.realtime.subscribe(encounterId, {
      onSignal: (s) => signals.push(s),
      onStatus: (s) => statuses.push(s),
    })

    await waitFor(() => statuses.includes('live'))
    expect(sockets).toHaveLength(1)
    expect(sockets[0]!.joins).toHaveLength(1)
    // Critical: access_token must be present on the very first phx_join so RLS authorizes it.
    expect(sockets[0]!.joins[0]!.payload.access_token).toBe(guestJwt)

    // Emit a projection signal and verify only version metadata is forwarded.
    sockets[0]!.emitChange('encounter_projections', { encounter_id: encounterId, version: 7 })
    expect(signals).toEqual([{ encounterId, scope: 'projection', version: 7 }])

    // Simulate network drop -> offline -> online -> fresh authenticated channel -> live.
    window.dispatchEvent(new Event('offline'))
    expect(statuses.at(-1)).toBe('offline')
    expect(sockets[0]!.closed).toBe(true)

    window.dispatchEvent(new Event('online'))
    expect(statuses).toContain('reconnecting')
    await waitFor(() => sockets.length >= 2 && statuses.at(-1) === 'live')
    expect(sockets[1]!.joins[0]!.payload.access_token).toBe(guestJwt)

    // Simulate unexpected channel error -> bounded automatic reconnect -> live.
    sockets[1]!.failChannel(`realtime:rollinit:${encounterId}`)
    await waitFor(() => sockets.length >= 3 && statuses.at(-1) === 'live')
    expect(sockets[2]!.joins[0]!.payload.access_token).toBe(guestJwt)

    unsub()
    expect(sockets.at(-1)!.closed).toBe(true)
  })
})
