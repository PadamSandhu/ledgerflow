# ledgerflow

Tracks amounts authorized, captured, settled, refunded, and charged back against an underlying double-entry ledger. All operations result in one or more pairs of debits and credits of whole numbers of cents, within a single SQLite transaction, and a chain of hashes over all journal entries. All write operations expect an Idempotency-Key, and return 409 if the same key is used with differing input. Drizzle is used as the ORM.

## Quick Start

```bash
npm install --no-package-lock
npm run typecheck
npm test
npm run dev
```

Seed a local SQLite file:

```bash
LEDGERFLOW_DB_PATH=./ledgerflow.sqlite npm run seed
```

## HTTP Routes

- `GET /api/payments` / `POST /api/payments`
- `GET /api/ledger/reconcile`

## License

MIT
