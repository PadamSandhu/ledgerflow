# LedgerFlow

Double-entry financial ledger and idempotent payment state-machine explorer built with Next.js App Router, TypeScript, Drizzle ORM, and SQLite (`sql.js`).

## Architecture

- **Double-Entry Core (`src/ledger/`)**: Enforces normal balance sides (`debit` for `asset`/`expense`, `credit` for `liability`/`equity`/`revenue`), positive integer minor-unit amounts, single-currency and explicit FX clearing entries, optimistic account versioning, overdraft guards, and a SHA-256 hash chain across all journal entries.
- **Persistence (`src/db/`)**: Typed Drizzle ORM schema (`accounts`, `journal_entries`, `ledger_lines`, `payments`, `idempotency_records`) backed by atomic SQLite transactions.
- **Idempotency Middleware (`src/ledger/idempotency.ts`)**: Canonical SHA-256 request fingerprinting, response replay for matching retries, `409` conflict rejection on payload mutation, and concurrent in-flight locking.
- **Payment State Machine (`src/payments/`)**: Deterministic transitions across `created -> authorized -> captured -> settled -> refunded -> disputed -> dispute_won / dispute_lost` with partial captures, basis-point fee splitting, proportional refunds, and chargeback escrow accounting.
- **Explorer UI & API (`src/app/`, `src/components/`)**: Next.js 13.4 App Router views for T-accounts, journal hash-chain inspection, interactive lifecycle simulation, and trial-balance reconciliation.

## Local Setup

```bash
npm install --no-package-lock
npm run typecheck
npm test
npm run dev
```

Seed a local SQLite database file:

```bash
LEDGERFLOW_DB_PATH=./ledgerflow.sqlite npm run seed
```
