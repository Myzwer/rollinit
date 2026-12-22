# Rollinit — product specification

Version 1.0, approved starting scope (2026-12-22). Later changes are expected during real implementation and playtesting. P1 = foundational; P2 = committed; P3 = experimental but intentionally built with a toggle/removal path. P2 is not a future MVP backlog.

## Purpose

One place for the DM to run tabletop combat: initiative, creature references, incoming damage, tactical information, action economy, important reminders, and corrections. A synchronized, desktop/tablet-first player companion makes damage logging and initiative effortless and gives players voluntary reasons to pay attention between turns. Physical tabletop play is unaffected if the app fails.

**Hard boundaries:** zero recurring infrastructure cost; strictly no AI in live combat; original visual design; full DM control; D&D 2024 mechanical baseline with support for legacy/homebrew data and manual adjudication; no migration of player character management away from D&D Beyond. Host online because Josh prepares on Windows and runs sessions on Mac, while guests use a separate Wi-Fi network.

## 1. Persistent preparation

### Party roster (P1)
- Permanent player/character display identities; select only attendees for each encounter.
- Temporary player-controlled participant can be added for one encounter without modifying the roster.
- Do not store PC HP, AC, passive perception, class mechanics, spells, inventory or other sheet data. A DM-controlled allied creature is instead an ordinary creature instance with ally allegiance.

### Creature library (P1/P2)
- Import an existing stat block from user-provided structured JSON (P1). The source can be published, homebrew, PDF excerpt, screenshot or text prepared independently.
- Optional integrated AI importer (P2, provider/cost validation required) converts supplied text/image into the exact same versioned structured creature format. It neither discovers nor invents a creature. The external JSON route is never dependent on a paid API; provide a copyable, versioned ingestion prompt/schema for ChatGPT/Cursor/other AI.
- Valid import is automatically saved to the library; optional inspect/edit afterwards. No required review wizard, manual stat-block creation flow or field-by-field entry. Invalid input is rejected with actionable validation errors; uncertain/unobservable automation is flagged and falls back to manual adjudication.
- Persistent reusable creature definitions, original reference description/source (optional private source image), HP/AC/speeds/saves and relevant defense/ability mechanics. Preserve original descriptions supplied by Josh for reference; never ship copyrighted third-party content as fixtures or public assets.
- AI preparation derives succinct mechanical summaries, tactical tags, relevant offensive/defensive/reference-only classification, action economy, resources, supported triggers, helpful ability synergies and curated tactical cues. No unbounded scripting or invented facts. Keep optional creature-specific notes editable. Most creatures should require no further preparation.
- Separate actual ability action type from tactical group(s) and view classification. One ability may appear under more than one group. Suggested groups: single target; clustered enemies/area; battlefield control/whole battlefield; escape/reposition; defense/survival; support/recovery; utility/reference. Display the compact mechanics first; expand to mechanics and original description/flavor only when needed.
- Global nav link to library; allow importing directly from encounter builder without losing current draft. Basic search/edit/delete; delete or edit library definition must not mutate prepared/active snapshot without explicit intended update.

### Encounter builder (P1/P2)
- Name encounter; select PC participants, temporary participants, allied and enemy creatures. Click/select library entry, add to combatants pane, adjust quantity; for quantity >1 choose shared or individual initiative. Each instance retains distinct identity, HP and resources, even when sharing definition/initiative.
- Initial creature visibility (visible/hidden); starting player label/nickname separate from immutable-in-combat DM creature name. Set generic player labels by default (Skeleton 1, Undead 2, etc.). Optional creature-specific note / HP override.
- Enter physically pre-rolled monster/ally initiative during preparation; values editable at start. Empty initiative values allowed until launch. Shared groups have one initiative field; ungrouped individuals each have their own.
- Save, edit, duplicate/delete prepared encounters. Minimal mandatory prep: name, participating PCs, creatures, quantities, grouping. No global encounter notes, broad encounter playbook, boss phase switching or encounter scripting.

## 2. Live authoritative combat (P1/P2)

### Initiative and control (P1)
- Start prepared encounter into initiative collection; participants submit their own physical initiative totals while DM sets battlefield and minis. DM sees private full values and incoming status; can enter/correct missing values and ties. Separate Begin Combat action starts round 1.
- Persistent scrollable initiative sidebar, clear current and true next, independent DM creature identities and shared player nickname, HP/resource summary where useful. Defeated creatures dim and are skipped in traversal, not deleted.
- Advance by DM or active PC End Turn (active PC only). Concurrency and duplicate prevention. Grouped creatures act in one entry, with individual state; initiative advance skips defeated group members, and skips an all-defeated group.
- Inspect any creature without changing active turn. During a DM-controlled turn default to its offensive view; during PC turn default to last inspected creature's defensive view. Manual selection/view overrides until normal turn transition; retain inspection while switching Stats/Damage.
- Routine HP/resource changes and mark ability used are quick; rare corrections in dedicated Overrides surface. DM can correct initiative, skip, rewind/select turn, correct round, add/duplicate/reveal/hide/remove/restore/defeat creatures, modify HP/resources, pause/resume/end. Changing turn must not silently undo consequences. Reaching 0 HP highlights for DM confirmation; DM marks defeated or restores if needed.
- Shared stat block reference for identical creatures, with individual creature state controls.

### Contextual stat block (P1/P2)
- Stats workspace supports Offense, Defense, Full; full original stat block accessible at all times. Offense shows useful tactical options, succinct mechanics, action type and current availability. Defense prioritizes AC, saves, resistances/immunities/vulnerabilities, relevant defensive/reaction traits and off-turn actions. Full preserves reference-only abilities and original wording.
- Ability use is explicitly recorded by DM (distinct from expanding its description); show previously used, round/count and remaining availability when applicable, including intentionally unlimited uses. No enforced targeting or outgoing damage tracking.
- Creature-specific tactical notes and AI-generated synergies displayed quietly in context. Examples: an ability whose save automatically fails for a grappled target, a teleport that has a special interaction with shadows, or an opening ability. Never assume the app knows positional or condition state.

### Damage (P1/P2)
- Players select a revealed enemy, enter damage components with type, and submit as one damage instance. Fast single-type path; multi-type cart (12 piercing + 15 radiant = one hit); multiple hits remain separate instances even in one turn. DM can report typed damage for an allied NPC or manual correction.
- Players report damage as adjudicated at table (hit confirmed, save outcome accounted for); do not capture attack rolls, spell resource use, or whether a PC cast a spell. No enemy damage to PCs is tracked.
- Server applies deterministic ordinary damage silently, including known immunity, resistance and vulnerability. Uncertain conditions/specific defensive decisions route to pending DM approval with apply-normal, appropriate option or manual override; ordinary submissions never require approval. Preserve ordering and consistency of applicable pending hits.
- DM Damage tab is a private chronological, attributable transaction history and pending-attention queue, including original typed components, resulting effective damage, resolution and corrections. No public chronological battle log.
- Players see cumulative confirmed effective damage on a creature, not why damage changed, exact HP, or hidden defense data. Submission states: pending/confirmed/rejected with neutral feedback. Aggregate effective damage must not reveal a max-HP cap; track overkill/HP changes separately from damage taken.
- Distinct concentration check for each qualifying damage instance while concentrating, after damage modifications. Display DC, CON save modifier, needed roll (when straightforward), maintain/lost controls; DM rolls physical dice. Corrections that affect resolved downstream prompts/resources must be flagged for explicit review, not silently replayed as new decisions.
- Manual healing / HP overrides / optional temporary HP for DM creatures; no PC HP. Transaction history enables correction/undo and reliable refresh/reconnect. Any unusual homebrew mechanic remains overrideable.

### Monster resource mechanics and cues (P2)
- Availability/use counters for actions, bonus actions, reactions, legendary actions (costs and refresh), legendary resistances, recharge abilities, limited-use/at-will spells, generic/custom resource pools and creature concentration.
- Use generic counters for legacy spell slots if useful, not a separate spellcasting subsystem. No universal spell database or enforcement.
- Warn at end of turn if genuinely relevant unused actions/bonus actions remain; dismiss/continue. Refuse no reasonable DM choice; allow corrections and manual resource overrides.
- Recharge: at start of applicable creature turn, prompt only if needed; DM rolls die and marks ready/not ready. Automatically refresh only deterministic, correctly configured pools.
- Active monster concentration and effects: track ability reference, ongoing reminder/timing, end/lost/replace. Remind about start/end-of-turn effects or repeat saves without tracking PC conditions or enforcing saves. If trigger cannot be observed electronically (cast spell, telepathy, position, grappling), surface a contextual reference, not automated detection.
- Villain actions are separate from legendary actions. Available after enemy/PC turn for hostile creatures (support configured opposing turns for allied use if needed); one villain action per round; each individually once per encounter; recommended opener/crowd-control/ultimate order is not enforced; unused actions remain available next round. Preserve relevant between-turn opportunity before advancing/resetting next combatant. DM can use or skip; no AI selection.
- Cue priorities: passive reference; contextual indicator; urgent, dismissible modal only for time-sensitive decisions (e.g. concentration). Generic creature-authored, supported trigger cues for start/end turn, relevant damage type, health threshold, recharge, round/initiative timing or death; no exhaustive popup spam. No encounter-wide strategy panel/event scripting.

## 3. Player companion (P1–P3)

- Browser access via encounter join URL/QR/code; anonymous authenticated player session, choose/claim participating character. DM can release/reassign seats. Reconnect and hydrate state, including after refresh or tab wake. No paid account/player install.
- Round 1: progressive initiative reveal as each combatant acts; current turn and truthful on-deck alert, no full list, no earlier alert for “next PC” across an intervening monster. Already revealed enemy can be selected for damage even before first initiative turn. Hidden enemies not disclosed by any channel (including IDs/counts, stats or journal). From round 2 reveal full visible order, not hidden reinforcements.
- Your turn / on-deck information; personal elapsed timer from authoritative turn-start timestamp; no countdown, flashing pressure, rankings, forced advancement. Configurable by DM. Player End Turn only on their own active turn.
- Enemy cards: public label and collaborative player nickname, confirmed cumulative damage; no exact mechanics. DM always retains true name and sees nickname alongside it. Rename any visible enemy together; change history attributed by player and timestamp; DM can intentionally view history/journals. Default player unlock of collaborative features at start of round 2, with damage available in round 1.
- Shared enemy intelligence: editable suspected AC/range, guessed HP, believed bloodied/reaction state, suspected resistance/vulnerability/immunity by damage type (unknown/normal/resistant/immune/vulnerable), observed ability/trait information, shared per-creature journal with attribution/time and nickname history. Entirely independent of authority; not reset or verified by engine, may be completely wrong. No auto-disclosing actual defense info.
- Private personal free-text preparation notes (not visible to other players or normal DM, no character-sheet duplication).
- Experimental action suggestions: click another participating PC, free-text suggestion for upcoming turn; one editable suggestion per sender/recipient/upcoming turn, attributed, delivered in a non-blocking start-of-turn card, dismiss individually or all, expire at end of turn, recipient opt-out and DM feature toggle. No general chat, anonymous spam, sounds, notifications outside relevant turn.
- Player statistics/recap only from existing data; no additional DM chores or live rankings. Player-facing “YOU WON!!!!! …again…” style victory screen; optional party damage, rounds/duration, most damage, largest hit, number of name changes, most enemies defeated only if reliable attribution exists. Ties transparent. No scoring/ranking during live combat.
- Optional “Make Your Mark” award: DM may assign to a player and creature when confirming defeat or completing encounter; not necessarily final damage dealer. No mandatory award, narrative input or permanent tracking (Josh tracks separately already). If absent, omit. End recap experimental and disableable.

## 4. App, lifecycle, and integrations

- Cloud Vercel + Supabase free; cross-platform same URL. Local development only for coding/testing, not local production/offline runtime.
- Single owner secure sign-in; members authenticated without conventional accounts; private data isolated server-side. Readiness check, clear unavailable/restoration instructions if free Supabase project paused. Use no artificial keepalive requirement or paid upsell.
- Real-time authoritative updates and independent intel updates; recovery after connection interruption. If cloud fails, retain already loaded read-only references if feasible; banner and stop writes when offline. No offline commands/queue/reconciliation.
- Keyboard shortcuts; Stream Deck-compatible secure commands (P2). No bespoke Stream Deck plugin required; verify actual supported integration method. Do not let hotkeys fire while editing inputs; commands use same authorization and concurrency controls.
- Persistent library, roster, app settings, prepared encounters. Active/lobby encounters persist until completed/abandoned/deleted, never age-expire. On confirmation, complete encounter then optional recap; archive/expire after seven days; manually delete or optionally preserve memorable encounter. Temporary damage ledger, journals, intel, names, private notes, suggestions and recap expire with encounter. No campaign analytics/history.
- Basic safe export/import of persistent creature library, roster, prepared encounters/settings (P2); prevent accidental overwrite; backups independent of hosted service; do not include secrets. Completed archive default cleanup, optional explicit retention.

## Excluded (do not re-introduce)

VTT, maps, grid, movement/positions, dice, character sheets, PC stat blocks/HP/resources/spell/inventory, PC condition mechanics, D&D Beyond integration, spell lookup database, automatic PC targeting, adjudication of hits or player saves, recording outgoing monster-to-PC damage, live AI, general rules scripting, general chat, prediction games, reaction spam, minigames, live player leaderboard, campaign manager, multi-DM/SaaS/billing features, multi-phase boss transitions, global encounter notes/strategy editor, manual creature creation wizard, offline play/sync, paid hosting.

## Decisions still to validate

- Which prepaid AI provider Josh already has; evaluate ingestion quality, token consumption, and optional capped cost only with approval. External JSON is the guaranteed path. No provider-specific requirements in live mechanics.
- Exact supported damage modifiers, resource reset semantics, trigger schema, RLS/atomic commit design and tests during Phase 0. 2024 rules as baseline; legacy/specific homebrew may override. Do not expand into full rules enforcement.
- Minor UI copy, default tactical tags, and exact victory statistic selection refine in build. The product scope above is authoritative; user can revise during playtesting.
