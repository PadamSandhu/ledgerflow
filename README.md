# ledgerflow

![SQLite](https://img.shields.io/badge/SQLite-065f46?style=flat-square&logo=sqlite&logoColor=white)
![Drizzle ORM](https://img.shields.io/badge/Drizzle_ORM-047857?style=flat-square&logo=drizzle&logoColor=white)
![Double-Entry](https://img.shields.io/badge/Double--Entry-1e293b?style=flat-square)
![Integer Cents](https://img.shields.io/badge/Integer_Cents-334155?style=flat-square)

On top of a standard double-entry ledger stored in SQLite via Drizzle, `ledgerflow` models various stages of payment authorization, capture (including partial), settlement, refund and chargeback. All state transitions result in appropriate pairs of debits and credits, denominated as integers representing cents, and a SHA-256 hash of the previous row's hash. All changes for a given state transition occur within a single transaction.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="./docs/architecture-dark.svg">
  <source media="(prefers-color-scheme: light)" srcset="./docs/architecture-light.svg">
  <img alt="LedgerFlow Architecture" src="./docs/architecture-light.svg">
</picture>

## Payment state graph

```mermaid
stateDiagram-v2
    [*] --> created
    created --> authorized : authorize
    authorized --> captured : capture
    captured --> captured : partial capture
    captured --> settled : settle
    captured --> refunded : refund
    captured --> disputed : dispute
    settled --> refunded : refund
    settled --> disputed : dispute
    refunded --> refunded : partial refund
    refunded --> disputed : dispute
    disputed --> dispute_won : resolve_dispute_won
    disputed --> dispute_lost : resolve_dispute_lost
    dispute_won --> [*]
    dispute_lost --> [*]
```

## Write invariants

All mutations under `/api/payments` require an `Idempotency-Key` to be supplied. If the same body is POSTed again, the previous result will be returned. Any variation, for example in amount of cents, will result in a 409 response. No amounts are ever represented as floats. Zero-sum totals for each account, and continuity of hashes back to the first row, can be checked via `GET /api/ledger/reconcile`.

## Local setup & SQLite seeding

![LedgerFlow double-entry ledger and payment overview](./docs/demo.gif)

You will need to initialize your `.sqlite` file prior to running the Next.js app. The various state-machine, idempotency and hash continuity tests can then be run against a separate database:

```bash
npm install
LEDGERFLOW_DB_PATH=./ledgerflow.sqlite npm run seed
npm run dev
```

<details>
<summary><code>npm run typecheck && npm test</code></summary>

```bash
npm run typecheck
npm test
```

</details>
