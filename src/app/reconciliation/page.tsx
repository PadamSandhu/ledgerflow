import React from 'react';
import { getDefaultLedgerDatabase } from '../../db/client';
import { ensureSeededLedger } from '../../db/seed-data';
import { listAccounts } from '../../ledger/accounts';
import { listJournalEntries } from '../../ledger/engine';
import { runReconciliation } from '../../ledger/reconcile';
import { ReconciliationStatus } from '../../components/ReconciliationStatus';
import { JournalEntryTable } from '../../components/JournalEntryTable';

export const dynamic = 'force-dynamic';

export default async function ReconciliationPage() {
  const ledgerDb = await getDefaultLedgerDatabase();
  await ensureSeededLedger(ledgerDb);

  const report = runReconciliation(ledgerDb);
  const accounts = listAccounts(ledgerDb);
  const entries = listJournalEntries(ledgerDb, 30);
  const accountsById = Object.fromEntries(accounts.map((acct) => [acct.id, acct]));

  return (
    <div className="space-y-8">
      <div>
        <h1 className="text-xl font-semibold tracking-tight text-slate-900">
          Trial Balance &amp; Audit Integrity
        </h1>
        <p className="mt-1 text-sm text-slate-600">
          Full verification comparing aggregate debits vs credits, recomputing account balances from raw lines, and validating the SHA-256 journal chain.
        </p>
      </div>

      <ReconciliationStatus report={report} />

      <JournalEntryTable
        entries={entries}
        accountsById={accountsById}
        chainValid={report.hashChain.valid}
      />
    </div>
  );
}
