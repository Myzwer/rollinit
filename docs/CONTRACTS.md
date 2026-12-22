# Rollinit — contracts, decisions and open questions

Status: Phase 0 foundation output. Authoritative for implementation details **below** the approved product documents (PRODUCT, WORKFLOWS, ARCHITECTURE, DESIGN, ROADMAP, ACCEPTANCE). If this file conflicts with those, the approved documents win and this file must be corrected through the integration lead. Items marked **OPEN** are unresolved and listed again in [Open questions](#open-questions).

## 1. Repository map and ownership

Gate 0 approved four Phase 1 workstreams: **Combat engine**, **Preparation and ingestion**, **DM console**, **Player companion**. The real combat engine belongs to the engine workstream, not the integration lead. Everything not listed under a workstream is shared and frozen: it changes only through a coordinated integration-lead patch, a committed baseline and rebases of affected branches. A workstream may always *add new files* inside its own paths.

| Workstream | Owns (create/edit) | Notes |
|---|---|---|
| **Combat engine** | `src/domain/**` except `src/domain/contract.ts`; `api/encounters/**`; `api/health.ts`; new server-only wiring files under `api/_server/**`; engine tests (`src/domain/**/*.test.ts`, `tests/engine/**`, new `supabase/tests/engine-*.test.ts`) | Owns the real reducer, the projector (`src/domain/projection.ts`) and production reducer wiring into `createCommandHandler`. Must keep `PublicProjectionV1`/`SeatProjectionV1` and `tests/contracts.test.ts` passing. No UI. |
| **Preparation and ingestion** | `src/features/prep/**`; `api/creatures/**`; `api/library/**`; `docs/ingestion-spec-v1.md`; new `supabase/tests/prep-*.test.ts` | Routes `/encounters*`, `/library*`, `/party`, `/settings`, including the **Start encounter** action (calls `library.startEncounter`, then navigates to the DM lobby). |
| **DM console** | `src/features/dm-console/**`; `api/streamdeck/**` (only once Stream Deck is verified/enabled) | Routes `/live/:id/lobby` (**DM lobby**: review initiative, seats, Begin Combat) and `/live/:id`. All mutations via `CommandAdapter`. |
| **Player companion** | `src/features/player/**`; `api/join/**`; `api/collab/**`; new `supabase/tests/player-*.test.ts` | Routes `/join`, `/join/:code`, `/play/:id/lobby` (**player lobby**: own initiative), `/play/:id`, `/play/:id/recap`. Collaboration writes go through the existing row-command RPCs. |

**Shared integration interfaces (integration lead, frozen during Phase 1):**

| Path | Purpose |
|---|---|
| `src/schemas/**` | Canonical Zod schemas and inferred types |
| `src/domain/contract.ts` | Reducer/context/outcome types |
| `src/fixtures/**` (incl. generated `json/`) | Synthetic fixtures; new fixtures via the lead |
| `supabase/migrations/**`, `supabase/tests/support/**`, existing `supabase/tests/*.test.ts` | Schema, RLS/grants, privileged functions, DB harness |
| `api/_lib/**` | Command pipeline, store ports, SQL/memory stores, HTTP helpers |
| `src/lib/adapters/**` (types, registry, mocks, future production adapters), `src/lib/stores/**` | Client adapter interfaces and stores; production adapters are wired by the lead at integration |
| `src/lib/ui/**`, `src/lib/shortcuts/**`, `src/styles/**` | Design system and tokens; additions by request |
| `src/router/index.ts`, `src/router/meta.d.ts`, `src/components/**`, `src/views/**`, `src/App.vue`, `src/main.ts`, `index.html` | Router assembly and app shell (each workstream edits only its own `features/<name>/routes.ts`) |
| `package.json`, `package-lock.json`, `.npmrc`, `.nvmrc`, `tsconfig*.json`, `vite.config.ts`, `vitest.config.ts`, `eslint.config.js`, `.prettierrc*`, `.prettierignore`, `.gitignore` | Tooling; dependency additions go through the lead |
| `scripts/**`, `docs/generated/**` (generated), `docs/CONTRACTS.md`, `tests/contracts.test.ts`, `tests/support/**` | Generators, contract docs and contract tests |
| `AGENTS.md`, `00-START-HERE.md`, `docs/{PRODUCT,WORKFLOWS,ARCHITECTURE,DESIGN,ROADMAP,ACCEPTANCE}.md` | Approved handoff documents |

**Commits (Gate 0):** agents may commit completed, verified work locally within their assigned worktree and paths. No merges, pushes, deployments or hosted-resource changes without explicit authorization.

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

**Gate 0 decisions (applied to the contracts):**

16. **Unknown defenses apply normally.** When a creature's defense list for a damage type is `unknown`, ordinary damage resolves at face value and the effective component is marked `modifier: "defenses_unknown"` (private ledger; DM console shows an indication; never projected). `unknown_defenses` is **not** a `PendingReason`. A known conditional defense that may affect the damage still pends with `conditional_defense` and a `damage_adjudication` prompt.
17. **Collaboration unlock is sticky.** `LiveStateV1.collaborationUnlockedAt` is set by the engine when the round first reaches `features.collaborationUnlockRound` and is never cleared by round/turn corrections; rewinding to round 1 does not re-lock. Integrity: null in the lobby, non-null at/after the unlock round. The projector exposes `features.collaborationUnlocked = features.collaboration && live && collaborationUnlockedAt !== null`, which the SQL row commands already read. Hidden creatures remain protected independently (absent from every projection; `target_not_found`).
18. **Route ownership** as in §1 and §6.
19. **Owner authentication:** email + password for the single DM account (`IdentityAdapter.signInOwner({ email, password })`). Players use the anonymous session + seat-claim flow (`ensureGuest`, `lookupLobby`, `claimSeat`).
20. **Realtime:** prefer Supabase Realtime Postgres Changes on the sanitized `encounter_projections` table (see §5), subject to integration verification.
21. **Four workstreams; local commits allowed** (see §1).

## 4. Server (`api/`) — integrated in Phase 2A

**One server-side data strategy.** Every endpoint runs over a single privileged port, `ServiceDb` (`api/_server/service-db.ts`): `select(table, postgrestQuery)` and `rpc(fn, namedArgs)`. Production uses `RestClient` (plain `fetch` to PostgREST with the server-only service-role key; no `@supabase/supabase-js` on the server). The PostgreSQL integration tests use `PgServiceDb` (`supabase/tests/support/pg-service-db.ts`, node-postgres running as `service_role` with the same PostgREST subset and named-argument RPC calls). `buildServices(db, auth)` in `api/_server/runtime.ts` builds every handler from one `ServiceDb` and one `AuthVerifier`, so the tests exercise the code that serves requests. Unconfigured servers fail closed (`unavailable`).

**Authentication.** `SupabaseAuthVerifier` validates the bearer token with GoTrue (`/auth/v1/user`). Owner endpoints additionally require a non-anonymous user listed in `app_owner`. Players are anonymous Supabase users whose membership is the claimed seat (`encounter_participants.user_id`). Roles are always decided from trusted tables, never from the request body.

| Endpoint (POST unless noted) | Who | What |
|---|---|---|
| `/api/encounters/command` | owner, seat holders | `CommandEnvelope`. Player row kinds → collaboration RPCs; DM row kinds (`seat.release`, `encounter.keep`, `encounter.delete`) → owner RPCs; everything else → engine pipeline (`processCommand` → `reduce` → `commit_encounter_command`). |
| `/api/encounters/snapshot` | owner, seat holders | `{ encounterId }` → `DmSnapshot` (owner) or `PlayerSnapshot` (stored projections + own seat + allowed collab rows). Missing/foreign = `not_a_member`. |
| `/api/encounters/manage` | owner | `start` (`{ requestId, preparedEncounterId }`, idempotent: `requestId` becomes the encounter id), `replace_join_code`, `list`. |
| `/api/library` | owner | `{ op, ... }` library operations (creatures via `validateCreatureImport`, party, prepared, settings, export, restore plan/apply). |
| `/api/join/lookup`, `/api/join/claim` | any verified session | Lobby names only / claim a seat. |
| `GET /api/health` | public | Database reachability, no details. |
| `/api/creatures/ai-import` | owner | Disabled (no provider selected); returns `feature_disabled`. |

**Engine pipeline.** `PipelineDeps.resolveContext` loads, after authorization, what the pure reducer needs (`ReducerContext.libraryDefinitions` for an owner's `creature.add`, `collab.nameChangeCount` when an encounter completes). `PipelineDeps.commitEffects(prev, next)` derives suggestion transitions (`deliver` at the recipient's turn start, `expire` when it ends or is skipped, `expireAll` on completion/abandon), committed atomically with the state as `p_effects`. Responses: `{ ok: true, result: { status: applied|duplicate|stale_noop, commandId, encounterVersion, data? } }` or `{ ok: false, error }`; messages never contain hidden data and unexpected failures are logged server-side by name only.

**Migration `20261222160000_integration.sql`** (additive; replaces functions, drops no data): `commit_encounter_command` gains `p_effects` and upserts state participants (temporary PCs) before projection validation, which now also requires a seat projection per participant; `create_encounter` is idempotent per (id, owner); `replace_join_code`; `library_apply` (atomic library writes and restores, foreign-owner rows rejected); invitation hash cleared on completion/abandon; execute granted to `service_role` only; tables added to the `supabase_realtime` publication when it exists.

**Join codes** (`src/schemas/join-code.ts`): 12 characters from `ABCDEFGHJKMNPQRSTVWXYZ23456789` (no 0/O/1/I/L/U), displayed `XXXX-XXXX-XXXX`. Create, lookup and claim all use `normalizeJoinCode` (uppercase, spaces and hyphens removed) and `hashJoinCode = sha256(normalized)`. Only the hash is stored; unredeemed invitations expire after 12 hours; replacing a code keeps claimed seats.

**OPEN:** the Vercel web-handler export style (`export function POST(request)`) is unverified until an authorized deployment.

## 5. Snapshot and realtime contract

- Two snapshot shapes (`DmSnapshot`, `PlayerSnapshot` in `contracts.ts`). The server chooses the shape from verified membership; a player never receives `LiveStateV1`.
- Realtime delivers only `RealtimeSignal { encounterId, scope: projection|collab|seats, version }`. Payloads are never used as data. Clients **refetch**, apply a snapshot only if its `version` is newer, coalesce bursts into at most one extra fetch, and refetch on reconnect/wake/focus. No replay, no offline mutation queue, no client reconciliation.
- Connection states: `connecting | live | reconnecting | offline | backend_unavailable`. Mechanical writes are allowed only when `live` (`useConnectionStore().writesAllowed`).
- **Transport:** `createSupabaseAdapters` subscribes with `@supabase/realtime-js` to Postgres Changes on `encounter_projections`, `encounter_participants` and the five collaboration tables, filtered by encounter, with the user's access token. RLS limits which row events each user receives; events are signals only and every one triggers an authorized snapshot refetch. Unverified until a real Supabase stack: RLS-filtered delivery, publication membership and reconnect behaviour. Private Broadcast remains the fallback; the client contract is unchanged either way.

## 6. Client structure

**Adapters** (`src/lib/adapters/types.ts`): `IdentityAdapter`, `CommandAdapter`, `SnapshotAdapter`, `RealtimeAdapter`, `HealthAdapter`, `LibraryAdapter`. Features call `useAdapters()`; they never import fetch/Supabase. Production: `createSupabaseAdapters` (`src/lib/adapters/supabase/`) — `@supabase/auth-js` for owner password and anonymous guest sessions, `/api/*` for every read and write, realtime signals as above. `main.ts` always registers them in production builds. The mocks (`createMockAdapters({ role, scenario })`, fixtures re-validated with the strict schemas, no game logic) load only through a dynamic import on a development server without `VITE_ADAPTERS=supabase`; the DM `?fixture=` preview and `/play-demo` are development-only and absent from production bundles. The only fixture content in a production bundle is the synthetic creature examples in the ingestion spec prompt.

**Layouts:** `RouteMeta.layout: 'fill'` (used by the live console) makes the shell exactly viewport-height on tablet/desktop with an unpadded, non-scrolling main region; views scroll their own regions.

**Store ownership** (single writer each):

| Store | Owns | Written by |
|---|---|---|
| `useSnapshotStore` | the one live snapshot, version, fetch error | itself (`connect`, `refresh`, `handleSignal`) |
| `useConnectionStore` | connection status, write gate | realtime status callback |
| `useIdentityStore` | session identity | sign-in/out |
| Feature stores | UI-local state (selection, form drafts, filters) | the owning workstream only |

Server data is never copied into feature stores; features read it through the snapshot store and derive view models with pure functions.

**Routes** (`meta: { title, owner, requires, area, layout? }`; guards are UX only, the server re-authorizes):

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

Phase 2A adds `supabase/tests/integration-flow.test.ts`: the real endpoint handlers (`buildServices`) over the real engine and SQL commit functions — creature import, prepared encounter, idempotent start, join with a formatted lower-case code, code replacement, temporary PCs, shared initiative, mixed damage with resistance and a flat reduction, duplicate and reused command ids, concentration prompt, concurrent player/DM advance, stale guards, pending conditional damage, historical correction, reveal, suggestion delivery/expiry/opt-out, collaboration unlock and stale intel, refresh recovery, stranger denial, completion recap and closed invitation, and legendary/villain interludes. Player responses are scanned as raw HTTP text for hidden data.

**Not proven yet:** behaviour on a real Supabase stack (GoTrue email/password and anonymous sign-in, PostgREST exposure and named-argument RPC calls, Realtime Postgres Changes under RLS), the browser adapters against it, and deployment under Vercel.

## 8. Running things locally

```
nvm use                # Node 24 (.nvmrc)
npm ci
npm run dev            # SPA with mock adapters (VITE_ADAPTERS=supabase uses the real adapters)
npm run check          # typecheck + lint + format + schema drift + all tests + build
npm test               # unit + dom (fast, no DB)
npm run test:db        # real PostgreSQL via embedded-postgres (no Docker, no network)
npm run schema:generate / schema:check
```

`embedded-postgres` runs a PostgreSQL 17 binary that `npm ci` installs from an npm package (no Docker, no network access at test time) on a random free port in a temp directory per test file, deleted afterwards. The stub in `supabase/tests/support/supabase-stub.sql` emulates the roles/`auth` schema; **it is not applied to any hosted project**. A real local Supabase stack needs the Supabase CLI and Docker (neither is installed/running in the Phase 0 environment); `supabase/config.toml` was therefore not written and the real-stack run is an integration task.

## 9. Open questions

Resolved in Phase 2A: production store/auth client (one `ServiceDb` over PostgREST + `@supabase/auth-js`/`@supabase/realtime-js` in the browser), suggestion expiry (engine effects committed atomically), library write path (`library_apply`).

Decisions made in Phase 2A:

- Flat damage reductions apply once per damage instance, before resistance, consumed across eligible components in order; immune components are skipped. Anything conditional stays DM-adjudicated.
- A suggestion's recipient sees it only once it is delivered at the start of their turn; senders see their own pending and expired suggestions.
- Reactions refresh at the start of each creature's own turn (including every creature in a shared slot and a DM `turn.select`).
- The end-of-turn reminder is decided by the engine (first Next Turn raises it, the next continues); the console only displays it.
- The invitation hash is cleared when an encounter completes or is abandoned.

Still open:

1. **Real Supabase verification** (see §10). Account/project settings are not touched without owner approval.
2. **Vercel handler export style** is unverified until an authorized deployment.
3. **AI importer provider** stays unselected and disabled.
4. **Dev-tooling audit.** The full audit's moderate advisories are in the dev-only test chain; nothing ships to the browser. Non-blocking.

## 10. Prerequisites for a real Supabase + Vercel deployment (not done; needs owner approval)

1. A Supabase project created or chosen by the owner (none was created, modified or reused).
2. Auth settings: email/password for the owner; **anonymous sign-ins enabled**; **open sign-up disabled**. Create the owner user, then insert its id into `public.app_owner`.
3. Apply `supabase/migrations/*` in order to an empty project (non-destructive; never against an unrelated database). Confirm the `supabase_realtime` publication exists before the integration migration, or re-run its publication block.
4. Vercel environment: server-only `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`; browser `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY` (`VITE_ADAPTERS` is ignored by production builds). Never prefix the service-role key with `VITE_`.
5. Verify on the real stack: owner sign-in and anonymous join, PostgREST named-argument RPC calls with the service role, Realtime delivery filtered by RLS (player receives public + own seat only), function export style and cold-start behaviour, and the scheduled retention sweep.
