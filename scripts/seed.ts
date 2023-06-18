import { createRawLedgerDatabase } from '../src/db/client';
import { seedSamplePayments } from '../src/db/seed-data';

async function main() {
  const db = await createRawLedgerDatabase(process.env.LEDGERFLOW_DB_PATH || './ledgerflow.sqlite');
  await seedSamplePayments(db);
  db.close();
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
