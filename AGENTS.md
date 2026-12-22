# Rollinit — agent instructions

## Mission and authority

Build an original companion to Josh's live, in-person D&D table. Reduce DM cognitive workload and keep players engaged with the fight. Do not replace D&D Beyond, physical miniatures, status rings, dice, spoken adjudication or the DM. The DM owns every mechanical decision; automation is assistive, deterministic and overrideable.

The approved product and workflow documents are authoritative. Architecture and design are agreed direction; implementation specifics must be validated during the foundation. If earlier conversations, Cursor review notes, fixture examples or code comments disagree with these documents, use the latest approved documented decision. Ask Josh/project lead only for consequential product decisions, access, spending or unresolved conflict; do not block progress for minor choices.

Read `docs/PRODUCT.md`, `docs/WORKFLOWS.md`, `docs/ARCHITECTURE.md`, `docs/DESIGN.md`, `docs/ROADMAP.md` and `docs/ACCEPTANCE.md` before implementation. Then focus on the sections relevant to your assigned phase.

## Absolute rules

- No AI in live combat: no model calls, model decisions, generated runtime rules, or executable code supplied by imports. AI is optional, preparation-only stat block transformation.
- Core use must cost $0/month. No paid subscriptions, auto-reloads, paid API evaluation, service upgrades or external provisioning without explicit authorization. A limited, optional, user-approved prepaid AI import budget is the only cost exception.
- Cloud-hosted single-owner personal architecture. Windows desktop preparation and MacBook live play share the same state. Players can use guest Wi-Fi. No offline mutation/reconciliation or second local combat engine.
- No D&D Beyond integration, PC HP/resources/stat sheets, outgoing damage to PCs, combat map, movement automation, conditions tracking for PCs, dice rolling, universal rules engine, public chat, campaign log.
- No scraping third-party content or bundling proprietary sourcebooks/stat blocks. Accept user-supplied source material privately for preparation. Use synthetic fixtures; no actual characters, players, secrets or live credentials in Git.
- Never send authoritative monster stats, hidden combatants, unrevealed initiative order or private notes to unauthorized clients. Do not rely on CSS or frontend conditions for secrecy.
- Server-authoritative mechanical commands with authenticated membership/ownership, atomic commits, unique command receipts and turn-occurrence guards. Only validated commands in; never accept a client-proposed mechanical state.
- The DM must be able to correct/reverse mistakes without changing reusable creature definitions. Never silently adjudicate an unobservable condition.
- Do not run a destructive or live migration, reset/overwrite existing hosted databases, touch unrelated Supabase/Vercel projects, or deploy without explicit owner approval. No account settings changes. No service-role keys or importer API keys in browser bundles, Git, reports or client logs.

## Worktree discipline

Before edits, report `pwd`, `git rev-parse --show-toplevel` (if present), `git status --short`, `git branch --show-current`, `git rev-parse HEAD` and `git worktree list`. For a new repo, report the pre-init state and verify afterwards. A Cursor chat label is not proof of the actual worktree. Stop if the path/branch differs from the assigned checkout or unrelated changes are present. Preserve unrelated work; never clean, reset, stash or discard it.

After Phase 0, each agent owns its assigned files only. No competing changes to shared schemas, migrations, root tooling/lockfile, shared adapters, router or design tokens. Contract changes need a coordinated patch by the integration lead, a committed baseline, and rebases/tests of affected branches. Don't invent a local divergent contract to unblock yourself. Keep commits logically scoped; no blind merges or force pushes.

## Quality bar

- Prefer straightforward pure functions, constrained data types and explicit state transitions to generic abstractions or a scripting system.
- Use TypeScript strict mode, runtime validation at trust boundaries, accessible semantic controls, and documented error/recovery states.
- Test meaningful behaviors, not only render success. Validate actual permission policies, direct endpoint calls, concurrent mutation retries, stale clients and hidden data in responses/WebSocket payloads.
- Keep normal combat operations quick. Separate rare overrides from live controls. Silent updates by default; contextual cues for attention; active prompts only when justified.
- Never claim a test or deploy succeeded without evidence. Report skipped tests and uncertainties explicitly.

## End-of-task report

Include phase/workstream, exact physical repo path, branch/HEAD, summary of implementation, changed paths, contracts followed/changed, test commands and results, limitations or unresolved issues, and next steps. State whether hosted resources were touched, whether any paid calls were made, and whether all unrelated work was preserved. Continue only within the authorized scope.
