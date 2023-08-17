import { createLedgerDatabase } from '../src/db/client';
import { ensureSeededLedger } from '../src/db/seed-data';
import { runReconciliation } from '../src/ledger/reconcile';

async function main() {
  const filePath = process.env.LEDGERFLOW_DB_PATH || './ledgerflow.sqlite';
  const ledgerDb = await createLedgerDatabase({ filePath });
  const seeded = await ensureSeededLedger(ledgerDb);
  const report = runReconciliation(ledgerDb);

  console.log(
    JSON.stringify(
      {
        seeded,
        filePath,
        isBalanced: report.isBalanced,
        entries: report.entryCount,
        accounts: report.accountCount,
        headHash: report.hashChain.headHash,
      },
      null,
      2
    )
  );
  ledgerDb.close();
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
