# Rollinit — Phase 0 contracts, decisions and open questions

Status: Phase 0 foundation output. Authoritative for implementation details **below** the approved product documents (PRODUCT, WORKFLOWS, ARCHITECTURE, DESIGN, ROADMAP, ACCEPTANCE). If this file conflicts with those, the approved documents win and this file must be corrected through the integration lead. Items marked **OPEN** are unresolved and listed again in [Open questions](#open-questions).

## 1. Repository map and ownership

| Path | Purpose | Owner after Gate 0 |
|---|---|---|
| `src/schemas/` | Canonical Zod schemas and inferred types: creature, live state, projections, commands, errors, contracts, export, import, ingestion | **Integration lead only** |
| `src/domain/` | Pure engine contract (`contract.ts`), turn-order helpers, **reference** projector | Engine workstream (contract file: integration lead) |
| `src/fixtures/` | Synthetic fixtures (TS) and generated canonical JSON in `src/fixtures/json/` | Integration lead (add new fixtures per workstream via the lead) |
| `supabase/migrations/` | PostgreSQL schema, RLS/grants, privileged functions | **Integration lead only** |
| `supabase/tests/` | Real-Postgres security and concurrency tests | Integration lead; workstreams may add files |
| `api/_lib/` | Server command pipeline, store ports, SQL/memory stores, HTTP helpers | Integration lead |
| `api/**` routes | Vercel functions (Phase 0: stubs that fail closed) | Backend/engine workstream |
| `src/lib/adapters/` | Client adapter **interfaces**, registry, mock adapters | Integration lead (mocks may be extended) |
| `src/lib/stores/` | Snapshot, connection, identity stores | Integration lead |
| `src/lib/ui/`, `src/styles/`, `src/lib/shortcuts/` | Design system | Integration lead; additions by request |
| `src/router/index.ts`, `src/components/` (shell) | Router assembly, app shell | Integration lead |
| `src/features/prep/` | Library, roster, encounter builder, settings/backup | **Prep workstream** |
| `src/features/dm-console/` | Live lobby + console, overrides | **DM console workstream** |
| `src/features/player/` | Join, lobby, live companion, recap | **Player workstream** |
| `scripts/` | `generate-schema-artifacts.ts` | Integration lead |
| `docs/generated/` | **Generated**: never edit by hand (`npm run schema:generate`) | n/a |

Workstreams edit only their own `features/<name>/` folder (including its `routes.ts`). A change to anything shared needs a coordinated patch by the integration lead, a committed baseline and rebases of affected branches.

## 2. Contract index

Generated reference (regenerated and drift-checked by `npm run schema:check`):

- `docs/generated/command-matrix.md`: every command: actors, authorization, lifecycle, commit mode, turn guard, errors, output.
- `docs/generated/command-envelope-v1.json`: JSON Schema of every command input.
- `docs/generated/public-projection-v1.json`, `seat-projection-v1.json`: what a player may ever receive.
- `docs/generated/creature-schema-v1.json`, `ingestion-spec-v1.scaffold.md`: creature import contract (the preparation track owns the final prompt/spec).
- `src/fixtures/json/**`: canonical JSON fixtures (creatures, states, projections, command envelopes, library).

Human-readable sources: `src/schemas/commands.ts` (`COMMAND_META`), `errors.ts` (`ERROR_CODES`), `contracts.ts` (snapshots/realtime), `features.ts` (toggle defaults).

## 3. Decisions made in Phase 0

1. **Single repo, no workspaces.** Vue 3.5, Vue Router, Pinia, Tailwind 4, Reka UI, Lucide, Zod 4, Vite 8, Vitest 5, TypeScript 6.0 (the highest version supported by `typescript-eslint` at the time of writing), Node 24 (`.nvmrc`). All versions pinned exactly (`.npmrc save-exact`).
2. **Engine = pure reducer.** `(state, command, ctx) -> { state, projections, data, events } | error`. The server supplies actor, time, ids and public ids through `ReducerContext`; the reducer reads no clock, network or randomness. Phase 1 implements it; Phase 0 provides the contract and a deliberately small *reference projector* (`src/domain/projection.ts`) that defines exactly what players may see.
3. **Hybrid storage.** Relational rows for ownership, seats, receipts, projections and collaboration; bounded JSONB for the private live state and creature definitions. `encounters.version` is the only version counter.
4. **Write path.** Browser → `POST /api/encounters/command` → verified identity → strict `CommandEnvelope` → trusted role from DB membership → `COMMAND_META` role/authorization/lifecycle → idempotency receipt lookup → stale turn-occurrence check → pure reducer → `commit_encounter_command` RPC (CAS on version; state + projections + receipt + version in one transaction; bounded retries that re-run **all** checks). Failed commands are not applied and not receipted.
5. **Idempotency precedes validity.** A retry of an already-applied command returns the stored outcome (`duplicate`) even if the state has since moved on. Reusing a command id with a different payload/kind/actor returns `command_id_reused`. Receipts live as long as the encounter.
6. **Stale turn-occurrence intents are durable no-ops** (`status: "stale_noop"`), not errors, and are checked *before* seat/active-turn checks so a double-tapped "End my turn" after the DM advanced is harmless. Authorization (role, membership, lifecycle) is still checked first.
7. **Projections are strict allowlists**, written by the server in the same transaction as the state: one `public` document plus one per seat. Hidden combatants never appear (no ids, counts, gaps). The lobby lists no creatures at all. Max/current HP never appear (`confirmedDamage` is uncapped). SQL additionally rejects any projection containing a forbidden key, a wrong version or an unknown seat.
8. **Database permission model.** `anon`: nothing. `authenticated` (including anonymous sign-in guests): `SELECT` only, through RLS, on an allowlist; **no** INSERT/UPDATE/DELETE and **no** EXECUTE on any application function. All writes go through `SECURITY DEFINER` functions (empty `search_path`) executable by `service_role` only. `encounters.state`, creatures, receipts, other seats' projections and other players' private notes are unreadable by players; the DM cannot read players' private notes; the invite hash column is unreadable by everyone but `service_role`.
9. **Join.** The join code is high-entropy; only its SHA-256 is stored. Lookup/claim are service-role RPCs, rate limited per user (10 failures / 10 min) and per encounter (60), with one generic failure for wrong/expired/ended codes. A seat claim is an atomic conditional update; a user holds at most one seat per encounter; rejoin is idempotent; the DM can release a seat and access ends immediately because RLS depends on the seat row.
10. **Retention.** Completing an encounter sets `expires_at = completed_at + 7 days` unless `keep`. RLS hides expired runs even before the sweep; `sweep_expired_encounters()` deletes only expired, un-kept completed/abandoned runs and cascades only their temporary data. An optional `pg_cron` schedule is created **only if** the extension is already enabled (the migration never enables extensions).
11. **Realtime = version signal + refetch.** See §5. No per-second timer messages; elapsed time derives from authoritative timestamps.
12. **Collaboration writes are "row commands"** (own guarded RPC + receipt, never touching mechanical state or `encounters.version`): seat membership → idempotent replay → lifecycle → collaboration unlock (public projection) → revealed target.
13. **Feature-toggle defaults** (`DEFAULT_FEATURE_TOGGLES`): collaboration on (unlock round 2), suggestions on, recap on, make-your-mark on, player timer `elapsed`, Stream Deck off, AI importer off.
14. **Concentration DC** = `min(30, max(10, floor(damage / 2)))`, no prompt for damage ≤ 0.
15. **Hidden target = nonexistent target** for players (`target_not_found`, identical body) in both command and collaboration paths.

## 4. Server command pipeline (`api/_lib`)

- `processCommand(deps, userId, body)` is a pure orchestration over the `EncounterStore` port (`load`, `resolveActor`, `findReceipt`, `commit`). `SqlEncounterStore` implements it over the privileged SQL surface; `MemoryEncounterStore` mirrors the semantics for fast unit tests and is **not** a security boundary.
- Handlers use web-standard `Request`/`Response` (`createCommandHandler`, `createHealthHandler`) so the same code runs under Vercel Functions and in tests. **OPEN:** exact Vercel function export style is unverified until the first deployment (no deploy was made).
- Responses: `{ ok: true, result: { status: applied|duplicate|stale_noop, commandId, encounterVersion, data? } }` or `{ ok: false, error: { code, message, retryable, recoverable, currentVersion?, issues? } }`. Messages never contain hidden data, stack traces or private ids. Unexpected failures become `internal` and are logged server-side only.
- Production wiring (integration lead): an `AuthVerifier` that validates the Supabase access token server-side, a store using the service-role key from server-only env, and the Phase 1 reducer. Until then `/api/encounters/command` fails closed (`unavailable`) and `/api/health` reports `unavailable`.

## 5. Snapshot and realtime contract

- Two snapshot shapes (`DmSnapshot`, `PlayerSnapshot` in `contracts.ts`). The server chooses the shape from verified membership; a player never receives `LiveStateV1`.
- Realtime delivers only `RealtimeSignal { encounterId, scope: projection|collab|seats, version }`. Payloads are never used as data. Clients **refetch**, apply a snapshot only if its `version` is newer, coalesce bursts into at most one extra fetch, and refetch on reconnect/wake/focus. No replay, no offline mutation queue, no client reconciliation.
- Connection states: `connecting | live | reconnecting | offline | backend_unavailable`. Mechanical writes are allowed only when `live` (`useConnectionStore().writesAllowed`).
- **OPEN:** transport (Supabase Realtime Postgres Changes on `encounter_projections` vs private Broadcast) must be validated at integration against a local Supabase stack. The contract above holds for both.

## 6. Client structure

**Adapters** (`src/lib/adapters/types.ts`): `IdentityAdapter`, `CommandAdapter`, `SnapshotAdapter`, `RealtimeAdapter`, `HealthAdapter`, `LibraryAdapter`. Features call `useAdapters()`; they never import fetch/Supabase. `createMockAdapters({ role, scenario })` serves fixtures (snapshots are re-validated with the real strict schemas) and enforces the real `COMMAND_META` roles/lifecycle/idempotency, but does **not** run game logic.

**Store ownership** (single writer each):

| Store | Owns | Written by |
|---|---|---|
| `useSnapshotStore` | the one live snapshot, version, fetch error | itself (`connect`, `refresh`, `handleSignal`) |
| `useConnectionStore` | connection status, write gate | realtime status callback |
| `useIdentityStore` | session identity | sign-in/out |
| Feature stores | UI-local state (selection, form drafts, filters) | the owning workstream only |

Server data is never copied into feature stores; features read it through the snapshot store and derive view models with pure functions.

**Routes** (`meta: { title, owner, requires, area }`; guards are UX only, the server re-authorizes):

| Route | Owner | Access | Data |
|---|---|---|---|
| `/encounters`, `/encounters/new`, `/encounters/:id/edit` | prep | owner | `library.listEncounters/listPrepared/savePrepared/startEncounter` |
| `/library`, `/library/import`, `/library/:id` | prep | owner | `library.*Creature*` (import via `validateCreatureImport`) |
| `/party`, `/settings` | prep | owner | `library.*Party*`, settings, export/import |
| `/live/:id/lobby`, `/live/:id` | dm-console | owner | `DmSnapshot` + commands |
| `/join`, `/join/:code` | player | public | `identity.ensureGuest/lookupLobby/claimSeat` |
| `/play/:id/lobby`, `/play/:id`, `/play/:id/recap` | player | member | `PlayerSnapshot` + commands |
| `/sign-in`, `*` | shell | public | `identity.signInOwner` |

**Keyboard shortcuts** (`useShortcuts`): single-key shortcuts are ignored while typing in an input/textarea/select/contenteditable/`role=textbox` and while a modal is open; no auto-repeat; modified keys obey the same modal rule unless `allowInModal`; shortcuts call the same guarded handlers as the visible buttons and never `preventDefault` on keys they do not handle.

**Design system**: tokens in `src/styles/main.css` (`@theme`), semantic names only. Components: `BaseButton`, `BaseInput`, `BaseTabs`, `BaseDialog`, `BaseDrawer`, `StatusBadge` (icon **and** text), `BaseCard`. No external fonts or visual dependencies. Touch target `min-h-touch` ≈ 44 px.

## 7. Security test coverage (what is actually proven, against PostgreSQL 17)

`supabase/tests/*` runs on a real throw-away PostgreSQL cluster with Supabase-compatible roles (see §8): catalog-level privilege audits (anon/authenticated/PUBLIC), direct-write and direct-RPC denial for signed-in players, RLS reads for player/other player/DM/non-member/anon, hidden-combatant leakage scan of everything a player can read, private-note isolation, seat release, expiry hiding, CAS under real parallelism, idempotent replay after state moved on, command-id reuse, stale occurrence no-op (including parallel double advance), lifecycle parity between SQL and TypeScript, projection forbidden-key/version rejection with rollback, join rate limiting and seat-claim races, collaboration gating, retention sweep scope.

**Not proven yet:** behaviour on a real Supabase stack (GoTrue anonymous sign-in, PostgREST exposure of `public` functions, Realtime), deployment under Vercel, and anything Phase 1 builds (engine rules).

## 8. Running things locally

```
nvm use                # Node 24 (.nvmrc)
npm ci
npm run dev            # SPA with mock adapters (VITE_ADAPTERS defaults to mock)
npm run check          # typecheck + lint + format + schema drift + all tests + build
npm test               # unit + dom (fast, no DB)
npm run test:db        # real PostgreSQL via embedded-postgres (no Docker, no network)
npm run schema:generate / schema:check
```

`embedded-postgres` runs a PostgreSQL 17 binary that `npm ci` installs from an npm package (no Docker, no network access at test time) on a random free port in a temp directory per test file, deleted afterwards. The stub in `supabase/tests/support/supabase-stub.sql` emulates the roles/`auth` schema; **it is not applied to any hosted project**. A real local Supabase stack needs the Supabase CLI and Docker (neither is installed/running in the Phase 0 environment); `supabase/config.toml` was therefore not written and the real-stack run is an integration task.

## 9. Open questions

1. **Unknown defenses.** The creature schema supports `unknown` damage-type lists. Recommendation for the engine: apply normal damage and flag the entry for DM review rather than guessing.
2. **Collaboration re-lock.** If the DM rewinds to round 1, should collaboration re-lock? Current behaviour follows the public projection (`collaborationUnlocked` derives from the round), so it re-locks; confirm.
3. **Realtime transport** (see §5).
4. **Supabase anonymous sign-ins** must be enabled for guests while open sign-ups can stay disabled for everyone else: verify the actual project settings at integration (an account-level setting this phase cannot touch).
5. **Production store/auth adapter** (`supabase-js` RPC vs `pg`) is undecided; the ports make either viable. `@supabase/supabase-js` and `@vercel/node` were intentionally not added in Phase 0.
6. **Suggestion expiry at turn end** is not implemented in SQL (status `expired` exists); the engine/command layer should mark delivered suggestions when the recipient's turn ends.
7. **Projector ownership.** The reference projector is in Phase 0 so the leak rules are testable; the engine workstream owns it afterwards but must keep `PublicProjectionV1`/`SeatProjectionV1` and the tests in `tests/contracts.test.ts`.
8. **Route ownership:** the DM lobby/console routes belong to dm-console; everything under `/encounters`, `/library`, `/party`, `/settings` belongs to prep. Confirm.
9. **Owner sign-in method** (magic link vs password) is not decided; `IdentityAdapter.signInOwner` accepts either.
10. **Commit approval.** The user-level rule says commit only after approval, while `00-START-HERE.md` instructs committing the verified foundation. Phase 0 followed the START-HERE instruction (local commits only, nothing pushed).
11. **Dev-tooling audit.** `npm audit --omit=dev` reports 0 vulnerabilities; the full audit reports 5 moderate advisories, all in the dev-only chain `@vue/test-utils → js-beautify → editorconfig/glob → minimatch`. Nothing ships to the browser. Review before Gate 0.
12. **Vercel handler style** (see §4).
