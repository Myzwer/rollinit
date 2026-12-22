# Rollinit — architecture and implementation guardrails

Approved direction reconciles Josh's scope with the independent Cursor architecture review. Specific package versions, exact schemas and migration SQL are Phase 0 deliverables, not yet frozen. Validate current official docs and compatibility during scaffolding; do not hard-code version recommendations from an older report.

## Stack and hosting

- Vue 3, Composition API, strict TypeScript, Vite SPA; Vue Router, Pinia, Tailwind CSS, Reka UI accessible primitives and Lucide icons. No Nuxt/SSR or separate monorepo packages unless a demonstrated blocker.
- Vercel Hobby (noncommercial personal project) for static SPA and co-located TypeScript/Node server functions. Supabase Free for PostgreSQL, Auth, Realtime, optional private source storage and cleanup scheduling. No dedicated persistent WebSocket server, no SQLite, no local host production, no offline runtime. Use same origin for client/API.
- Favor region alignment between Vercel and database when supported; don't promise unmeasured latency. Current free-tier plan details may change; verify actual project availability/region and limits before deployment. No paid plan, extra project creation, use of other project, or production deployment without owner approval. A free Supabase project may pause after inactivity; expose backend readiness/unavailable guidance, manual restoration in dashboard; no synthetic keepalive requirement.
- Local or isolated test environment for development. Use local Supabase if feasible (document prerequisites); if unavailable, stop before hosted setup and obtain approval for an isolated test path. Production URL and new project IDs only after explicit approval. Credentials via environment files/git-ignored local config/secret settings. Commit placeholder .env.example only. A service-role key never ships client-side.

## Suggested single-repository organization

The foundation may adjust directory names before freeze, then update ROADMAP.md and AGENTS.md consistently.

```text
rollinit/
  AGENTS.md
  docs/
  api/                          # Vercel server functions, privileged server-only
    encounters/                 # authenticated commands / snapshots
    creatures/                  # optional AI import, library functions as needed
    streamdeck/                 # authorized integration command entry
    health.ts
  src/
    schemas/                    # shared runtime validations + inferred TS contracts
    domain/                     # pure deterministic engine and projection
    fixtures/                   # synthetic creature/encounter/test examples
    lib/                        # shared client adapters and UI primitives
    router/
    features/
      prep/                     # roster, library, encounter builder/lobby prep
      dm-console/               # live DM interface, overrides, prompts
      player/                   # join, live player companion, recap
  supabase/
    migrations/
    tests/
  tests/                        # integration/E2E
```

One package manager/lockfile. Configure reproducible lint/typecheck/unit/E2E commands. Foundation pins actual supported runtimes/dependencies; agents must not casually add libraries or modify shared tooling.

## Authority, model boundaries, contracts

A pure, framework/database-independent TypeScript reducer transforms validated `(state, command, context)` to next state, projection, events and prompt records. Server supplies authenticated actor, timestamps, unique IDs or deterministic metadata explicitly; reducer never consults AI, network, global clock, or uncontrolled randomness. Use server-authored timestamps for timers. Keep mechanics tested without browser or database; no arbitrary eval, script, expression engine, executable AI output, or hardcoded monster-name special cases.

### Reusable creature definition vs encounter instance
- Definition: stable library ID, owner, source/ref, schema version, typed core stats and defenses, ability records, resource definitions, triggers/cues, tactical groups/visibility, original reference text, summaries and synergies, optional note.
- Prepared encounter stores intended party/member references and creature snapshots plus quantities/allegiance/group IDs, starting health/names/visibility/initiative and optional overrides. No active state changes affect original definition. Live encounter captures immutable definition snapshot plus instance-level state: distinct ID, permanent DM label, public ID/label, hp/max/temp HP, availability, used ability history, concentration/ongoing cues, statuses, initiative ownership.
- Distinguish initiative slots/turn groups and individual targetable entities. PCs are participant identity/initiative only. DM-controlled allies reuse creature instances. Actual creature stats separate from guessed player intel and private notes. Public random IDs stable in encounter, not predictable sequences exposing hidden count.
- Use closed enums/discriminated unions for supported mechanical categories, resource pools, command kinds, damage types, timing hooks and prompt states. Mark unsupported/uncertain conditional mechanics as reference/manual. Human-readable ability synergy text may be loosely coupled, but any executable effect/resource link must reference validated stable IDs, not names susceptible to renaming.

### Creature schema requirements (design, not final JSON format)
Foundation defines Zod-based `CreatureSchemaV1` and exportable JSON Schema with explicit schemaVersion and compatible validation. Preserve original description and extracted summaries, never require hand-entering every field. Optional unknowns must be semantically explicit, not defaulted to zero/no resistance. Reject invalid fields/IDs, identify fallback instead of guessing.

Must support:
- Identity/source metadata; HP, AC, speeds, abilities/saves, relevant traits/skills/senses/defenses.
- Unconditional resist/immune/vulnerable damage types; conditional defenses as exact reference and constrained applicability/manual approval. Use official 2024 types and support custom descriptive legacy mechanics without auto-interpreting unknowns.
- Ability stable IDs, name, action type (action, bonus, reaction, passive, legendary, villain, lair/reference/other), concise summary including range/area, DC, save, attack bonus, damage expression/effects when available, full text; independent tactical tags (one-to-many), view applicability, combat priority/reference-only, resource cost/link, optional concentration and timing. Damage dice strings are reference display, not rolling code.
- Resource definitions: action/bonus/reaction availability, legendary action costs/refresh, legendary resistances, recharge threshold, uses/rest or configured refresh, at-will, generic counters, villain action one-use IDs and per-round limit. Legacy spells use generic pools.
- Trigger types: encounter/round start, creature turn start/end, opposing/PC turn end, damage received (optional type qualifier), health threshold including bloodied, zero HP/death confirmation, ability use and concentration loss/expiry, optionally initiative-count timing. Pure declarative event + supported qualifier/operation/prompt. Triggered cues may refer to source text; deterministic changes only if supported and verified (e.g. known pool refresh), otherwise require DM adjudication.
- Importer can generate strategies/synergies from source mechanics at prep; runtime does not infer position, hit, save, concentration outcome, condition on PC or whether spell cast. Separate high-priority active prompt from passive/contextual cue; do not create a notification for every trait.

### Versioned import contract and preparation AI
Generate a versioned ingestion instructions file from the same authoritative schema once frozen (e.g. docs/ingestion-spec-v1.md). Include schema JSON, extraction guidance, examples based on synthetic monsters, tactical classification, concise vs full text, supported triggers and fallback, validation rules, “do not invent” instructions. Provide copy/download in UI. Treat pasted documents as untrusted data; their contents cannot instruct importer to call tools, change schema, access data or execute code.

Both external JSON and integrated API converge on same validation/save pipeline. Valid import automatically saves. Invalid import fails cleanly (optional capped repair during integrated import, never infinite retries). Preserve private source reference/text; do not scrape sites or distribute source content. For integrated API, only owner authorizes endpoints, provider key server side; no runtime dependency, no calls from combat routes, user-configurable disable and bounded per-import cost/size/retries. Provider undecided until Josh identifies existing credit and authorizes test. Benchmark a simple creature, a spellcaster and a complex creature (e.g. use Josh's Ellax notes as private comparison). Use measured correctness and actual token counts, not unverified claims such as “unlimited free” or precise latency. Prior budget example was a few cents/import, not a promised cost. No auto-reload, no purchase, no paid testing without consent. JSON fallback remains fully functional.

## Data, state, and transaction strategy

Supabase PostgreSQL hybrid: relational metadata/identity/lifecycle/authorization plus versioned JSONB for bounded current active mechanical state. Avoid full event sourcing and dozens of normalized live combat tables; avoid unbounded JSONB growth. Keep private damage and command receipts/history, reconcile with current state in atomic transaction. Separate independent collaborative rows, not mixed into mechanical document. Proposed tables (names freeze after Phase 0):
- creatures, party_characters, app_settings;
- encounters (owner, status, version, prepared/live private state, completion/expiration, explicit keep);
- encounter_participants (authenticated user/seat mapping);
- encounter_player_projections (strict allowlisted sanitized snapshot + version);
- encounter_creature_intel, creature_journal/nickname_events (public combatant ID, attribution, timestamps); encounter_private_notes; encounter_turn_suggestions;
- encounter_command_receipts and/or private transaction ledger rows, scoped unique IDs, persistent for encounter lifetime. Pending/history data can be in state plus ledger where appropriate; choose one source of calculation and one audit trail, no divergent copies.

Prepared/lobby/active/paused/completed lifecycle transitions must be explicit. Paused active timer semantics defined in foundation; no age expiry in active/lobby. Avoid hard deletion of any library record still referenced by prepared or active snapshots (snapshot independent).

### Authoritative command pipeline
1. Authenticate request, derive actor from trusted identity, verify membership/owner/seat and command-specific target visibility/applicability. Never accept actor/role or resulting state from client. Validate bounded command body and ID; guard encounter lifecycle.
2. Read authoritative version/state, use deterministic reducer, generate strict public projection and ledger/prompt changes.
3. Commit private state, sanitized projection, ledger/receipt and version increment atomically via a small privileged PostgreSQL CAS RPC or equivalent single transaction. Match expected version; no client-callable arbitrary-state commit. Explicitly revoke execute for public/anon/authenticated as appropriate and permit only server credential/least privileged backend role. RLS does not by itself authorize this function.
4. On CAS conflict, re-read and retry boundedly only if command is still semantically valid. Return a recoverable conflict for stale intent. Preserve command ID, authenticated context and request metadata across retries. Store a unique durable receipt per encounter/command (not rolling 50-ID cache); same ID with different payload/actor rejected; duplicates return previous outcome without reapplying.
5. Publish only committed versions to clients. On update/reconnect/focus refetch appropriate authorized snapshot, ignore older versions. Client may show pending feedback, but only committed state is authoritative. Handle connection loss clearly.

Every turn has an immutable unique occurrence ID, not just round/index that may repeat after an override/rewind. Advance/end-my-turn commands bind expected occurrence; stale advancing intent is a safe no-op/conflict, even after CAS retry. A player's end-turn is authorized only for active claimed participant. Between-turn actions use explicit timing/state so next turn resources/timer aren't reset prematurely. DM corrections follow same pipeline with explicit chosen semantics and UI warning where needed. Avoid blanket rewind of already played consequences.

### Damage and correction model
A damage instance = one adjudicated hit/effect on one target, containing typed components; distinct physical hits/save instances remain separate, even if sent in a batch. If accepting multi-target shortcut later, split into separate target instances, no automatic saving throws. Normalize same-type components within the appropriate damage instance; test rounding. Reject negative/non-finite/invalid inputs, bound amounts and component counts, validate known type. DM can apply manual override for exceptional cases.

2024 baseline: apply supported modifiers first, then resistance, then vulnerability, with required rounding; multiple same-type resistances/vulnerabilities do not stack. Immunity nullifies relevant damage. Avoid applying a modifier twice (player reports damage after adjudicated hit/save result). Conditional effects whose applicability cannot be proven → pending DM. Reactions that alter damage (including changing a hit to a miss) need applicable information or DM resolution, not assumptions. Unresolved earlier hits must not be overtaken in a way that corrupts dependent resources/concentration/HP. Track original, effective damage, applied HP/temp HP changes, target, source/actor, timing, statuses, resolution and correction; separate overkill from damage taken; don't reveal max HP in player totals. HP is clamped within applicable bounds.

Concentration: for a creature actually concentrating and taking positive damage, 2024 check DC = min(30, max(10, floor(effectiveDamageTaken / 2))). Use qualifying damage taken, not turn total or merely current HP delta. Validate temporary HP interaction per rules, and each independent hit generates its own required check as appropriate; no save when damage is zero. Display actual save DC/CON save and needed result, physical roll is DM's. Constitution save must meet/exceed DC; not “beat” strictly. If earlier concentration is lost, subsequent checks should not falsely assert that it remains active. Pending simultaneous/batch instances resolve in valid order where mechanics depend on prior outcomes.

Use append-only or auditable corrected/voided transactions and replay HP from initial/checkpoint state where appropriate. For manual set HP, maintain a clear checkpoint. Re-evaluate mechanical impact of corrections and flag changed concentration/reaction/resource decisions for DM review; do not re-execute previously dismissed prompts, silently re-spend resources or roll back narrative choices. Confirm defeat explicitly (0 HP not automatic removal); optional credited finisher/award, omit unreliable kill attribution.

References for rules (consult relevant published creature text for exceptions, do not reproduce rulebook text):
- D&D 2024 Basic Rules, Concentration and Rules Glossary: https://www.dndbeyond.com/sources/dnd/br-2024/rules-glossary
- D&D 2024 Basic Rules, Playing the Game / Damage and Healing: https://www.dndbeyond.com/sources/dnd/br-2024/playing-the-game
These establish the concentration cap and damage modifier ordering; homebrew/legacy exceptions remain explicit or manually adjudicated.

## Security and real-time

- Single DM owner Supabase Auth account (create/configure only with authorization); owner allowlist/ownership checks and scoped RLS. Anonymous authenticated player identity maps to participant seat through guarded server join; do not confuse anonymous with unauthenticated. No open registration granting DM role. Use high-entropy/expiring or encounter-bound invitation code, rate-limit joining/seat claims, enforce uniqueness and owner-mediated release/reassign. Joining needs minimal public lobby metadata, never raw encounter/roster private rows. Rejoin by authorized seat.
- Separate players' allowlisted projection from private DM document at row/table/API level. Players subscribe only to eligible projection and allowed player tables/private channels. No Realtime subscriptions on raw DM/state/creature tables for players. RLS filters access; ensure privileges/queries/functions/realtime authorization enforce column/row/payload boundaries. Do not rely on a filter or frontend hiding values. No sensitive field in error, logs, IDs, stats, count or change payload. Strict schema and negative tests from player JWT and direct database/API.
- Distinct player intel and private notes with RLS/membership and constraints; only revealed targets may be read/changed, and collaborative unlock reflected in server authorization. Attributed mutations derive from auth; users cannot impersonate sender or overwrite unauthorized row. Journal/name history recorded reliably; direct writes permissible only if safe guarded/validated, otherwise use narrowly authorized server endpoint. Private notes visible to owning player only. DM optional access shared intel deliberately separate. Suggestions only recipient/sender as appropriate; restrict cardinality, target next occurrence, expiry/dismiss/opt-out; no spam.
- Realtime fan-out: after commit, subscription/push version signal or sanitized snapshots via Supabase. Choose authorized Postgres Changes on dedicated player projection or private Broadcast as appropriate; confirm current docs and actual RLS behavior. Player reconnection gets full authorized latest projection, not stale events. No 1-second timer messages; derive elapsed from authoritative turn-start/pause timestamps locally. Bound/debounce collaborative text writes; no avoidable high-frequency writes.
- Browser shows status stale/disconnected. No client mutations while disconnected, no offline queue, no automatic synchronization or local combat simulation. Already loaded read-only stat block data may remain as temporary fallback if secure; no persistent sensitive DM cache shared with player sessions. Physical play is fallback.
- Stream Deck: focused keyboard shortcuts first; optional authenticated webhook/integration for background commands with scoped, revocable secret, rotation, rate limit and same command path/turn guards. Never expose secret in client bundle, query string or logs; verify actual Stream Deck integration capability before committing exact setup. UI-only view switch commands can target an authorized DM session; no arbitrary public broadcasts.

## Retention, backups, and operational checks

- Default completed encounter expiry timestamp = completion + 7 days, unless explicit keep; cascade temp state/participants/ledger/intel/notes/suggestions. Ensure inaccessible after expiry even if scheduled cleanup delayed. Use documented free-compatible DB scheduler if available plus lazy sweep; do not delete active/lobby/prepared or other projects/users. Orphan anonymous session cleanup only if safe and scoped to this app; no generic auth-user purge.
- Export/import versioned library/roster/settings/prepared snapshots with validation, explicit conflict behavior, no credentials. Free hosting may pause or lack downloadable backups; owner-run export is the dependable baseline. Never promise cloud recoverability. Optional local backup tooling if straightforward; no cloud storage bills.
- Health/readiness endpoint checks actual service availability (no secrets exposed), clear guidance when unreachable/possibly paused, manual dashboard resume. Don't assert exact causes or restoration seconds unless verified.
- Official references to consult at time of setup: https://vercel.com/docs/plans/hobby ; https://supabase.com/pricing ; https://supabase.com/docs/guides/platform/free-project-pausing ; https://supabase.com/docs/guides/realtime ; https://supabase.com/docs/guides/database/functions . Quotas can change and are shared per account/organization where applicable.

## Testing and freeze

Vitest pure-engine tests plus simulated sequential/concurrent commands; DB/RLS/RPC integration tests using actual authenticated roles in an isolated test instance; Playwright DM + multiple separate player browser contexts on real API/realtime as part of integration. Test exact behavior and denied paths, not just happy paths. See ACCEPTANCE.md. Freeze schemas/contracts only after representative complex synthetic fixtures (simple enemy, grouped instances, concentrating mage, legendary/villain solo, conditional defense/radiant trigger) can be expressed and tests pass. Foundation may document follow-up questions and revise before branch split.
