# Rollinit — implementation roadmap and Cursor workstreams

Goal: accelerate development with four concurrent agents once shared foundation is stable. No commercial MVP, no 3-week planning cycle. Build all committed P1/P2 features and intentionally isolatable P3 experiments, but sequence dependencies intelligently. Keep quality and scope appropriate to a personal app.

## Phase 0 — sequential foundation (one agent, no hosted writes)

Use 00-START-HERE.md prompt. Verify target and initialize a dedicated repo only if new. Do not provision, reuse or modify hosted Vercel/Supabase projects yet.

Deliverables:
1. Repo, Vue/Vite/TS stack, dependency pinning, lint/test/typecheck/build scripts, env example and gitignore (secrets, data, local backups, build output), minimal shared route stubs and navigation shell. Confirm actual compatibility rather than blindly using prior versions.
2. Shared design tokens, baseline components (buttons, input, tabs, dialog/drawer, status, card), responsive shell, keyboard shortcut conventions and no external visual dependencies needed for live use.
3. Zod creature, prepared state, DM live state, command/receipt, player projection, resource/trigger/prompt/damage, participant/intel/suggestion and export schemas; schema versioning, TypeScript inference. Define all commands with input/output/authorization/expected turn, CAS semantics and explicit errors. Contract for current snapshot and Realtime updates, feature toggle defaults.
4. Database migrations and restrictive RLS/grants/PUBLIC function controls, participant join/seat claim, atomic commit+receipt, projection separation, safe retention hooks. Verify using isolated local/test DB; if unavailable, report actual blocker instead of touching existing cloud projects. No personal roster/import source data.
5. Shared client API/realtime/identity adapter interfaces and test/mock adapters; specify store ownership, routes, view models and contract fixtures for multiple clients. Clear separation of server-only and client code.
6. Synthetic canonical JSON fixtures: simple enemy, same-definition multi-instance shared/individual initiatives, DM ally, concentrating caster with typed damage, solo with legendary+villain abilities, conditional defense/damage trigger. Include hidden combatant, round-one and round-two public projection examples, pending damage and between-turn states, completed recap with optional award. No copyrighted game text or real players. Ensure fixtures express key workflows without schema gaps.
7. Ingestion spec scaffolding from schema (final generated prompt/quality rules in prep track), baseline unit/contract tests, minimal privileged transaction and negative authorization tests. Establish verified test commands; no claim that full engine is ready.

**Gate 0**: Josh/project lead reviews actual report, checks agreed docs, reproducible build, schema fixtures, security boundaries and git baseline. Resolve blockers and contract ambiguities. Commit/tag baseline and permit branch/worktree creation only after authorization. Phase 0 is not an excuse to implement the entire application sequentially.

## Phase 1 — parallel worktracks

Use the exact authorized repository root and branch baseline from Gate 0. The integration lead creates four distinct physical worktrees/branches (example relative sibling names, not pre-existing paths):
- rollinit-wt-engine / feat/combat-engine
- rollinit-wt-prep / feat/preparation
- rollinit-wt-dm / feat/dm-console
- rollinit-wt-player / feat/player-companion

Each agent must verify `pwd`, real git root, worktree list, branch, HEAD, status. Do not infer from sidebar/chat labels. Work only in assigned worktree. Never edit main's unrelated WIP; never stash, clean, reset or force-push. Use independent feature branches, isolated local/test config and mock adapters where upstream isn't ready. No shared schema, tooling, migration, shared component or router edits without integration-lead-owned contract patch. Scope path assignments may be refined by Gate 0; document replacements before parallelism.

### Agent 1 — Combat engine and synchronization

Own `src/domain/**`, `api/encounters/**`, `api/health.ts`, engine and command tests. Implement all live command/state rules:
- Lobby initiative, turn lifecycle, group/ally/hidden behavior, true/next status, safe player End Turn, round reveal.
- Damage typed hit/cart, deterministic rules, pending/approval/override/replay, concentration, timers and resources, legendary/villain interludes, curated prompts, defeat/restore, lifecycle and recap data.
- Pure engine functions, versioned projections, trusted command endpoint, atomic commits + durable receipt, retry/idempotency and stale occurrence guard; tests of authorization and projection errors (integration-owned SQL migration changes if needed), simulated multiplayer.
- No UI or new provider code. Use fixtures and contracts; document supported vs manual homebrew. Deliver deterministic tests covering critical acceptance cases.

**Cursor prompt:** You own engine worktree only. Read AGENTS.md and docs, verify physical checkout, and use frozen shared contracts. Implement the engine and authenticated command pipeline above, with no frontend feature ownership. Test every state transition, correction, concurrency path, hidden-data boundary, lifecycle and 2024 mechanical primitive relevant to scope. If contract gap, report and coordinate patch; no divergent schema. No hosted writes or paid APIs. Commit scoped changes and report verification, tests, remaining contract issues.

### Agent 2 — Preparation and ingestion

Own `src/features/prep/**`, `api/creatures/**`, prep-related server routes assigned at Gate 0, `docs/ingestion-spec-v1.md`, prep tests. Deliver:
- Permanent creature library, party roster, import-first flow, auto-save valid JSON, optional edit/inspection, copyable generated ingestion instructions, strict validation/fallback.
- Optional integrated AI adapter and owner-only private import endpoint if provider approved; if not, leave configurable capability disabled with external JSON fully functional and report pending provider authorization. No live AI. No paid calls without owner consent.
- Encounter builder (selected roster/temp PC, ally/enemy, quantity/grouping, visibility, pre-rolled initiative, customization, stable snapshot), prepared list CRUD, launch lobby entry, backup/export/restore, safe conflict handling.
- Do not implement live combat logic or raw server-side model code; use frozen contracts. Quality fixture benchmark synthetic/simple, spellcaster, complex solo; later owner-supplied Ellax reference private and not committed.

**Cursor prompt:** You own preparation worktree only. Read all handoff docs, verify physical checkout, and build preparation/ingestion against frozen contract and shared UI. No manual creature creation wizard, no forced review, no global encounter notes. Valid imports save automatically. Keep optional provider separate, disabled until authorized, and no credentials/paid calls. Implement/test builder including shared initiative and allied NPCs, snapshots, export. Coordinate contract gaps. Commit scoped changes, report tests/limitations.

### Agent 3 — DM combat console

Own `src/features/dm-console/**`, `api/streamdeck/**` where assigned, DM UI tests. Deliver:
- Two-region design: persistent scrollable initiative + large Stats/Damage workspace. Offense/Defense/Full, auto and manual inspection, concise tactical group cards, independent usage controls, health summaries and group/ally handling.
- Start/lobby DM review and Begin Combat (coordinate route split with prep at Gate 0), resource/status/reminder handling, pending damage, concentration modal, attention states, transaction correction and separate Overrides surface. Mark defeated, pause/resume/end and optional Make Your Mark. DM can inspect shared intel intentionally, not private notes.
- Keyboard shortcuts and Stream Deck compatibility by authenticated scoped commands when feasible/verified, guarded input focus/turn semantics. Connection/read-only fallback; no offline execution.
- Build against mock adapters/fixtures before engine merges. Use shared command client, not direct private state writes. Preserve simple layout, no third panel.

**Cursor prompt:** You own DM console worktree only. Verify physical checkout/read docs. Implement the live DM workflows with agreed two-column layout and Stats/Damage tabs (ignore older three-pane proposal). Use mock fixtures while engine is in progress; all authoritative mutations through typed command adapter. Keep overrides separate and normal operations fast; interruption hierarchy, concentration, legendary/villain timing, creature-specific cues and actual keyboard/Stream Deck command integration as specified. No offline mutation, no global notes. No schema migration edits. Commit and report tests/visual verification.

### Agent 4 — Player companion

Own `src/features/player/**`, player join/UI test paths assigned at Gate 0. Deliver:
- Anonymous join/seat claim flow, lobby own initiative, reconnect, first-round reveal, visible enemies, true on-deck, personal elapsed turn timer and own End Turn.
- Typed damage cart supporting independent hits, fast single component, pending/confirmed, target selection, no secret explanations.
- Shared nicknames/history, editable suspected intelligence and creature journals, private notes; no authoritative writes. Suggestions optional constrained turn-start card. Round 2 unlock, all visibility/permission semantics enforced backend, not only UI.
- Lightweight victory recap from authorized data, toggles, desktop/tablet-first responsive layouts + mobile. No chat, PC sheets, damage to PCs, rankings during combat, unrelated minigames.
- Use typed projection/mock adapter, never import privileged rules state/creature definitions. Implement UI and test correct handling of backend denials and delayed updates.

**Cursor prompt:** You own player worktree only. Verify actual checkout, read all docs, use frozen public contracts and mock fixtures. Build join/lobby/live player companion and recap, keeping no hidden data in player client. Implement damage instance cart, initiative reveal and timer, authorized own End Turn, shared independent intel/nicknames/journals, private notes and optional suggestions. Observe round-one restrictions and desktop/tablet primary, mobile supported. No direct authoritative writes or PC tracking. Coordinate security/contract gaps without editing migrations. Commit and report tests/visual verification.

## Integration checkpoints (single integration lead)

1. Verify each agent worktree/branch/HEAD and clean scoped commits; compare shared contract hashes/baseline and tests. Do not integrate unreviewed schema/tooling divergence.
2. Merge engine and prep first; resolve necessary shared changes deliberately, validate imported creature → saved encounter → lobby → simulated command completion via actual API in isolated test DB. Run typecheck/build/unit/integration tests. Record exact SHA.
3. Merge DM and player one at a time, wire real adapters, preserve approved layouts. Test state updates, concurrent commands, secure roles, reconnect and actual anonymous membership against real isolated service. Review all changed migrations before applying anywhere.
4. Single stabilization pass: Playwright multi-context simulation, negative authorization tests, realistic encounter rehearsals, appearance/accessibility/responsive inspection; fix all blockers and rerun.
5. Obtain explicit owner approval for new isolated hosted Vercel + Supabase projects (confirm free slot). Configure production env securely, apply reviewed migrations to correct new project only, confirm real guest network cross-device joining and refresh/recovery. Never reuse unrelated Ship It or client/agency resources. Verify the intended deployment from Windows and Mac and at least two player devices.
6. In-person trial: one actual fight, physical fallback if needed. Gather concrete friction, only then refine prompts/categories/engagement toggles. Implement approved changes, not new speculative features. Free tiers, optional approved ingestion budget, no paid dependency.

## Release readiness

Refer to ACCEPTANCE.md. Core mechanical integrity, hidden-information protection, safe permissions, import and combat workflows, no AI in live play and persistent recovery are must-pass. P3 features can be disabled cleanly if they detract from the table. No claims about “100% coverage” or exact performance without measurement. Maintain concise change log and real known limitations. User approves scope changes; initial build is not frozen forever.
