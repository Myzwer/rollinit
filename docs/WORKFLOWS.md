# Rollinit — workflows and interaction contracts

The following flows define behavior, not pixel designs. Keep the number of mandatory interactions small. Where an uncommon state is ambiguous, resolve manually rather than inventing a rule.

## 1 — Creature preparation

**DM global navigation:** hamburger/off-canvas menu → Creature Library → Add New → Import JSON or AI Importer. Manual JSON import means importing externally generated JSON, not manually filling out a stat block. Either workflow uses the same schema.

1. Josh already has his creature's stat block; the app never fetches/recommends/generates creatures.
2. JSON: upload or paste a valid JSON creature (provide a Copy Ingestion Prompt action with current schema). AI: paste supplied text/image or upload supported extract; optional configured preparation-only provider. No URL scraping or implicit acquisition. Accept source material privately.
3. Validate shape, schema version, numerical constraints and supported mechanics. Invalid imports are not saved; provide readable errors and retry. Unknown or unsupported conditional mechanics become manual reference/cues with nonintrusive flag, not fabricated automation.
4. Save valid imports directly. Open the new library record with a success indication and optional edit/inspect; no required Review Draft/approval.
5. Inspect the generated condensed tactical view, full reference, resources, cues, and optional DM notes if desired. Editing is ordinary library editing; there is no from-scratch creation wizard.
6. The creature remains in the library, available for future encounters. If import is initiated from encounter builder, return with selected creature available and unsaved builder state intact.

**Expected path:** import → automatic save → optional edit; no required taxonomy, spell slot configuration, custom scripting or preparation note writing.

## 2 — Encounter preparation

Menu → Encounters → Create New. Two-column builder.

- Left: attending PC roster (toggle/add), Add Temporary PC, then searchable creature library and new import shortcut.
- Right: selected combatants. Creature card includes quantity, allegiance (enemy/ally), visibility, and optional settings. Quantity >1 reveals Shared Initiative checkbox. Shared group creates one turn slot; individual creates one slot per instance. All instances have distinct identifiers and state. Ally behaves mechanically like any DM creature and uses the same interface.
- Enter physical pre-rolled monster/ally initiative if desired. For individual grouping, each instance gets its own value. For shared grouping, one value per group. Altering quantity/grouping should preserve existing values when meaningful, otherwise clearly require missing values at start.
- Optional collapsed creature customization: initial public label/nickname, starting HP, a brief creature-specific note. No global notes or mandatory fields beyond core builder inputs. Default public labels reveal nothing about hidden mechanics.
- Name and Save Encounter. Prepared encounter is durable, edit/duplicate/delete possible. Capture stable creature snapshots for the encounter so later library edits don't unexpectedly change a prepared fight. Provide explicit choice if refreshing those snapshots later.
- From saved list, Start Encounter (does not start combat yet). If a creature isn't acting until later, it can be prepared hidden or introduced/revealed live.

## 3 — Starting combat

### Lobby and initiative collection

1. DM opens saved encounter and clicks Start Encounter; create/resume lobby showing QR/link/code and participants. Players join from guest Wi-Fi/tablet/laptop via browser, claim intended character. Existing anonymous identity can reconnect to seat; DM can release or manually substitute a seat. No player account registration form.
2. DM pulls out maps and minis and asks players to roll. Player lobby prompts for individual initiative total (physical dice). Submit/edit until Begin Combat; DM sees private values, progress and missing participants, and can override. No shared initiative order exposed during collection.
3. DM enters missing monster/ally values or corrects pre-rolls; resolve ties manually or via agreed default ordering (document it; DM override always).
4. DM presses Begin Combat when physical setup and numbers are ready; round 1 starts. Single authoritative active turn and start timestamp. No automatic start because everyone submitted.

### First round discovery

- DM always sees the complete order and hidden creatures.
- Player sees current public combatant and genuine on-deck notice if personally next; no upcoming preview of hidden names, count, initiative, true names or the unacted list. As visible combatants take first turns, their initiative entries are revealed. A player who is first or next is notified; don't notify a later PC early just because they are the next *player* across a monster turn.
- Separately, enemies visible on physical battlefield can be targetable before their initiative entry is revealed. Hidden creature remains inaccessible until DM explicitly reveals; if a hidden creature acts without reveal, present a generic unrevealed turn without identifying detail, then DM can choose reveal. Treat this as a suggested safe default to validate with Josh if UX conflict emerges.
- Damage input remains available from first round. At round 2, full visible initiative order and collaborative intelligence/nicknames/journals/suggestions become available. Unrevealed creatures stay hidden. Private prep notes can remain available earlier if useful; they disclose no encounter secrets.
- Rejoin/reload must reproduce exactly the authorized state of the encounter, not replay all past discovery notifications.

## 4 — Running combat

### DM everyday interface

Two persistent regions. Left sidebar: current round, scrollable complete initiative list, current/next, DM creature names plus public nicknames, health and defeat status, durable Next Turn at bottom. Grouped initiative contains individual monster summaries/HP; shared stat block, distinct resource controls.

Large right workspace: global **Stats / Damage** tabs. Stats includes **Offense / Defense / Full** toggles. Picking a creature changes inspection only, never initiative. In a monster or ally's turn, auto-inspect it in Offense. In a PC's turn, keep last relevant inspected creature and switch to Defense; if none, choose a sensible first visible DM creature or show a selection prompt. PC selection offers only identity/turn status, no PC stat editor. Manual mode choice lasts until next turn transition; moving to Damage preserves inspection. Full reference always accessible without navigating outside combat.

Offense shows tactical groups, condensed raw mechanics, action type, relevant availability and usage; expand for rules/full flavor. Use/mark-used is separate from expanding. Consider a small resource row and a curated synergy note. Defense prioritizes AC/saves/immunities, relevant reactions, legendary/villain options. No persistent third panel, no encounter strategy notes. At most one active actionable prompt overlay; related events grouped in attention list.

### DM turn start and end

1. Start turn: restore only known configured resources; check applicable spent recharge; display high-value creature cues and tactical synergies.
2. DM selects action/bonus action, physically rolls and narrates. Mark usage to update resource state; full description available. If creature starts/replaces/ends concentration, track it explicitly; remember ongoing effect cues. No damage dealt to PCs recorded.
3. End turn: remind only if meaningful available action/bonus action would otherwise be forgotten; use or dismiss/End Anyway. No gate merely for unused movement, unsupported effects, or every possible trait.
4. Between turns: preserve relevant legendary/villain action opportunity until DM uses/declines/skips (compact nonblocking attention affordance, explicit resolution if required before timing resets). If no applicable opportunity, advance immediately. Don't start next PC timer before an interlude is resolved. Player End Turn triggers the same process; only the active PC can request it. DM may override. Stale or duplicate requests cannot advance a second turn.

### Damage flow (player -> server -> DM)

Example: paladin selects enemy; enters 15 piercing and 12 radiant in one damage cart; submits one damage instance. A fighter's four hits are four instances; allow fast single-hit/repeat entry. Do not conflate sum of turn with hit, or multiple damage components with multiple concentration saves.

- Player picks target, enters amount/type, optionally adds components; confirm. If desired, "Log hit & add another" lets player quickly enter multiple independent hits. Damage submission also available outside own turn for reactions and similar game mechanics. Receipt shows pending or confirmed neutrally; client isn't its own source of truth.
- Server validates participant, encounter, public target, input and duplicate ID. Apply deterministic modifiers; if conditional defense or plausible applicable damage-affecting reaction requires adjudication, create pending item. Do not assume real hit/save/position with data absent. Preserve order where resources, pending damage, temp HP or concentration depend on sequence.
- Ordinary damage resolves immediately without DM clicks. Show resulting DM HP in sidebar; update cumulative effective player-facing damage. No automatic public explanation or exact current/max HP.
- Pending item highlights Damage tab; DM sees original typed values and supported options, adjudicates with one action or manual override. Concentration/time-critical cues get the higher-priority dismissible modal; calculate once per relevant resolved instance from actual damage taken, DM rolls and reports outcome. Optional defer has clear pending indication; never disappear unresolved.
- Damage tab fills main workspace, retaining initiative area. Pending first, then private attributable history including time, round, player or DM ally, target and raw/effective components, correction and resolution. The DM can change HP/heal or correct earlier transactions. If downstream choices such as an already resolved concentration check or reaction were affected, flag them for DM review. Don't silently replay narrative consequences.
- DM manually confirms defeated state (auto-flag at zero HP, no forced death). Grey out in initiative and skip automatically after confirmation. May restore. Can optionally assign final-damage credit/Make Your Mark during confirmation, without mandatory form.

### Exceptional operations

Separate **Overrides** surface (header tab/drawer, not third column). Contains manual adjustments: turn/round/order/ties/groups, skip/restore, add/duplicate/reveal/hide/remove creatures, starting/max/current HP/healing, resource/availability correction, undo/void/edit damage transaction, pause/resume, end/abandon. Confirm destructive operations, not routine combat clicks. Keep ordinary mark-used, next turn, resolve prompt, necessary immediate damage interactions on main screen. Changing current turn intentionally creates a new turn occurrence; do not automatically rewrite prior history or accidentally reset every resource during correction. Clarify what manual changes will do.

### Player live interface

Desktop/tablet primary, phone responsive. Left initiative, right selected enemy's details (nickname, confirmed damage, intelligence and shared journal), with accessible damage entry and private notes. Player name/identity, turn status and timer persistent and glanceable. Select enemy independently of active turn. All users see updated shared nickname; show editor attribution/history in creature journal, not a social feed. Shared intelligence toggles/ranges/notes never write to mechanical state. No automatic resets of their guesses. DM only sees this if deliberately opens intel peek; private player prep notes remain private by authorization.

When active player's turn starts, timer begins/updates locally against authoritative timestamp; End Turn button enabled. Optional suggestion card delivered quietly only at start; dismiss/opt out. Sender clicks another known participating PC, writes free text, can update one suggestion until recipient's upcoming turn; no general public chat. Expire when that turn ends. No notices while players are doing other things. Statistics are optional and derived entirely from existing logs, no tracking of what action or target DM used against PCs.

### Reconnect and failure

Connection indicator; refresh state on reconnect/focus and compare versions; don't resend stale actions blindly. If offline, stop live writes and explain state may be stale. DM may keep currently loaded reference data read-only as feasible. Return to physical play if app is unavailable. No local authoritative engine, queued offline mutations, autosync conflicts or mandatory recovery ritual.

## 5 — Ending combat

1. DM opens Overrides → End Encounter → confirm. Alternative abandon/delete is explicit; pause/resume does not count as completed.
2. Server finalizes encounter idempotently. No forced battle completion at zero enemy HP. If unresolved damage matters, warn with explicit options (resolve or finish anyway); no compulsory award or retrospective data entry.
3. Players see optional short victory recap with observed metrics and humorous message (“YOU WON!!!!! …again…”). Only use confirmed data; omit unknown stats, show ties, make no claims about mechanics not recorded. Optional Make Your Mark assignment (DM selects player/creature) can be made at creature defeat or completion; no requirement to assign.
4. DM returns to prepared encounter list. Completed archives accessible for brief review without clutter; manual deletion/optional keep available.
5. After seven days completed unkept encounters expire and related temporary data is removed. Never expire active/lobby encounters. Library, roster, settings, other prepared encounters unaffected.
