# Rollinit — Start here

**Build handoff v1.0 — 2026-12-22**

Rollinit is a personal, cloud-hosted combat companion for Josh's in-person D&D table. The name is a play on “roll initiative” and “rollin' it / innit.” This package is the initial release brief, not a commercial MVP. All committed functionality belongs to the intended initial application; priorities establish implementation order, not whether features ship.

## Install these project instructions

Extract this archive into a new, dedicated Rollinit project directory. Keep `AGENTS.md` at repository root and the `docs/` directory alongside it. Do not extract into or reuse an existing unrelated project. No code, cloud resources, dependencies, credentials, or deployment are included in this handoff.

Read in this order:

1. [AGENTS.md](AGENTS.md) — standing implementation rules.
2. [Product specification](docs/PRODUCT.md) — scope and final decisions.
3. [Workflows](docs/WORKFLOWS.md) — interaction behavior.
4. [Architecture](docs/ARCHITECTURE.md) — technical direction and contracts.
5. [Visual direction](docs/DESIGN.md) — layout, visual tokens and UX.
6. [Roadmap](docs/ROADMAP.md) — gated foundation, parallel work, integration.
7. [Acceptance tests](docs/ACCEPTANCE.md) — critical behaviors and release gates.

## Give Cursor this initial prompt

```text
You are the Foundation Agent for Rollinit, a personal D&D combat companion.

Read AGENTS.md and all documents in docs/ in full. They supersede the earlier
architecture consultation wherever a decision differs.

Implement Phase 0 only, as described in docs/ROADMAP.md. Begin by verifying
your actual filesystem path, whether the target is an existing Git repo, its
branch/HEAD, git worktree list, and working-tree status. If this is a new
directory, initialize a new isolated repository after verifying it is not an
existing or nested unrelated project. Preserve the handoff documents.

Establish the shared, typed foundation so four agents can subsequently work
in isolated worktrees. Use a single Vue 3 / TypeScript / Vite repository,
Supabase-compatible Postgres migrations and Vercel-compatible server-side
command handling. Create canonical schemas, authorization boundaries, route
and adapter contracts, mock fixtures, a shared design system, and initial
tests. Validate against the agreed acceptance cases and report any contract
ambiguities rather than silently broadening the scope. Favor a proven,
small architecture over abstractions that don't serve current features.

Do not start Phase 1, create/reuse/modify hosted projects, deploy, spend API
credits, or insert real party data. Do not change external account settings.
Use synthetic fixtures and local/test services. Report any setup blockers
requiring Josh's approval. If a hosted service is required for a later test,
propose a new isolated project and obtain approval before provisioning it.

Finish with exact physical worktree path, branch, HEAD, changed files,
dependency versions, architecture/contract decisions, tests and results,
unresolved issues, commands to run locally, and readiness for parallel
development. Commit the verified Phase 0 foundation to the dedicated repo
only. Do not launch the four implementation workstreams yet.
```

## What happens after Phase 0

Josh and the project lead review the foundation report, freeze the shared contracts against the acceptance fixtures, and authorize Phase 1. Four agents then work in separate Git worktrees, with explicit directory ownership. The roadmap includes handoff prompts for each track. Integration and live multi-client testing follow; only then is the app ready for an actual game.

Do not treat the initial handoff as a fixed forever specification. Real use and design review may change requirements. Record approved changes in the relevant document before implementing them.
