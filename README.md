# Rollinit

Personal, cloud-hosted combat companion for an in-person D&D table. It assists the DM; it does not replace dice, miniatures, D&D Beyond or the DM. Read `AGENTS.md` and the documents in `docs/` first, then `docs/CONTRACTS.md` for the contracts, server strategy, decisions, open questions and deployment prerequisites.

## Commands

```
nvm use && npm ci      # Node 24 (see .nvmrc)
npm run dev            # SPA with mock adapters and synthetic fixtures (development only)
npm run check          # typecheck, lint, format, schema drift, all tests, build
npm test               # unit + component tests (fast)
npm run test:db        # security, concurrency and end-to-end API tests on a throw-away PostgreSQL 17
npm run schema:generate  # regenerate docs/generated and src/fixtures/json
```

Copy `.env.example` to `.env.local` only when wiring real services; it contains placeholders and must never be committed with values. Service-role and importer keys are server-only and must never use the `VITE_` prefix.
