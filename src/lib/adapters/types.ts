import type { AppSettingsV1 } from '@/schemas/features'
import type {
  CommandEnvelope,
  CommandResponse,
  JoinClaimResponse,
  JoinLookupResponse,
} from '@/schemas/commands'
import type {
  ConnectionStatus,
  EncounterSnapshot,
  HealthResponse,
  RealtimeSignal,
} from '@/schemas/contracts'
import type { CreatureDefinitionV1 } from '@/schemas/creature'
import type { ApiError } from '@/schemas/errors'
import type { ExportEnvelopeV1, ImportConflictPolicy, ImportPlan } from '@/schemas/export'
import type { CreatureRecordV1, PartyCharacterV1, PreparedEncounterV1 } from '@/schemas/library'

/**
 * Client adapter contracts. Feature code depends ONLY on these interfaces (injected through
 * `useAdapters()`), never on fetch/Supabase directly, so the feature workstreams can be
 * built and tested against the mock adapters in parallel. Production implementations are
 * written once by the integration lead; they must honor the same semantics:
 *
 *  - Server-authoritative: every mechanical write goes through `CommandAdapter.submit`; there is
 *    no client-side state mutation, offline queue or reconciliation.
 *  - Reads return only what the caller is authorized to see (DM snapshot vs player snapshot).
 *  - Errors are values (`AdapterResult`), never thrown for expected failures.
 */

export type AdapterResult<T> = { ok: true; value: T } | { ok: false; error: ApiError }

export const ok = <T>(value: T): AdapterResult<T> => ({ ok: true, value })
export const fail = <T = never>(error: ApiError): AdapterResult<T> => ({ ok: false, error })

// ---- Identity ---------------------------------------------------------------------------------

export interface Identity {
  userId: string
  /** `owner`: the single registered DM account. `guest`: anonymous player session. */
  kind: 'owner' | 'guest'
}

export interface IdentityAdapter {
  /** Current session, or null when signed out. */
  current(): Promise<Identity | null>
  /**
   * Owner sign-in: email + password for the single authorized DM account (Gate 0 decision).
   * Open sign-up is not offered. Never stores, logs or puts credentials in a URL.
   */
  signInOwner(input: { email: string; password: string }): Promise<AdapterResult<Identity>>
  /** Creates an anonymous guest session for a player (no personal data), used by the seat-claim flow. */
  ensureGuest(): Promise<AdapterResult<Identity>>
  signOut(): Promise<void>
  /** Join flow: look up a lobby by code (rate limited, generic failure). */
  lookupLobby(code: string): Promise<AdapterResult<JoinLookupResponse>>
  claimSeat(input: {
    code: string
    participantId: string
  }): Promise<AdapterResult<JoinClaimResponse>>
}

// ---- Commands ----------------------------------------------------------------------------------

export interface CommandAdapter {
  /** The ONLY mechanical write path. The server derives actor/role/time; see COMMAND_META. */
  submit(envelope: CommandEnvelope): Promise<CommandResponse>
}

// ---- Snapshots + realtime ---------------------------------------------------------------------

export interface SnapshotAdapter {
  /** Latest authorized snapshot for the caller (DM vs player shape is server-decided). */
  fetch(encounterId: string): Promise<AdapterResult<EncounterSnapshot>>
}

export interface RealtimeHandlers {
  /** A version signal only; callers refetch. The payload is never used as data. */
  onSignal(signal: RealtimeSignal): void
  onStatus(status: ConnectionStatus): void
}

export interface RealtimeAdapter {
  /** Returns an unsubscribe function. Reconnect/backoff is the adapter's job. */
  subscribe(encounterId: string, handlers: RealtimeHandlers): () => void
}

export interface HealthAdapter {
  check(): Promise<HealthResponse>
}

// ---- Preparation library (owner only) ---------------------------------------------------------

export interface StartEncounterResult {
  encounterId: string
  /**
   * Plaintext join code, shown to the DM once; only its hash is stored. Null when a retried
   * start returned the already-created lobby (the DM can generate a replacement code).
   */
  joinCode: string | null
}

export interface JoinCodeResult {
  encounterId: string
  joinCode: string
}

export interface EncounterListItem {
  id: string
  name: string
  status: 'prepared' | 'lobby' | 'active' | 'paused' | 'completed' | 'abandoned'
  updatedAt: string
  /** Completed runs only: when the temporary record will be removed (unless kept). */
  expiresAt?: string
  keep?: boolean
}

export interface LibraryAdapter {
  listCreatures(): Promise<AdapterResult<CreatureRecordV1[]>>
  /** Validates with the shared import pipeline; invalid input is never partially saved. */
  saveCreature(input: {
    id?: string
    definition: CreatureDefinitionV1
    privateSourceText?: string
  }): Promise<AdapterResult<CreatureRecordV1>>
  /** Soft delete: existing prepared/live snapshots remain valid. */
  deleteCreature(id: string): Promise<AdapterResult<void>>

  listParty(): Promise<AdapterResult<PartyCharacterV1[]>>
  saveParty(input: {
    id?: string
    characterName: string
    playerName?: string
  }): Promise<AdapterResult<PartyCharacterV1>>
  deleteParty(id: string): Promise<AdapterResult<void>>

  listEncounters(): Promise<AdapterResult<EncounterListItem[]>>
  listPrepared(): Promise<AdapterResult<PreparedEncounterV1[]>>
  savePrepared(input: PreparedEncounterV1): Promise<AdapterResult<PreparedEncounterV1>>
  deletePrepared(id: string): Promise<AdapterResult<void>>
  startEncounter(preparedEncounterId: string): Promise<AdapterResult<StartEncounterResult>>
  /** New invitation for a live lobby/encounter: claimed seats stay, the old code stops working. */
  replaceJoinCode(encounterId: string): Promise<AdapterResult<JoinCodeResult>>

  getSettings(): Promise<AdapterResult<AppSettingsV1>>
  saveSettings(settings: AppSettingsV1): Promise<AdapterResult<AppSettingsV1>>

  exportAll(): Promise<AdapterResult<ExportEnvelopeV1>>
  planImport(envelope: unknown, policy: ImportConflictPolicy): Promise<AdapterResult<ImportPlan>>
  applyImport(envelope: unknown, policy: ImportConflictPolicy): Promise<AdapterResult<ImportPlan>>
}

export interface Adapters {
  identity: IdentityAdapter
  commands: CommandAdapter
  snapshots: SnapshotAdapter
  realtime: RealtimeAdapter
  health: HealthAdapter
  library: LibraryAdapter
}
