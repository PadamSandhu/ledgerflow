import React from 'react';
import { getDefaultLedgerDatabase } from '../../db/client';
import { ensureSeededLedger } from '../../db/seed-data';
import { listAccounts } from '../../ledger/accounts';
import { listJournalEntries } from '../../ledger/engine';
import { runReconciliation } from '../../ledger/reconcile';
import { TAccountCard } from '../../components/TAccountCard';
import { JournalEntryTable } from '../../components/JournalEntryTable';

export const dynamic = 'force-dynamic';

export default async function AccountsPage() {
  const ledgerDb = await getDefaultLedgerDatabase();
  await ensureSeededLedger(ledgerDb);

  const accounts = listAccounts(ledgerDb);
  const entries = listJournalEntries(ledgerDb, 25);
  const report = runReconciliation(ledgerDb);
  const recentLines = entries.flatMap((entry) => entry.lines);
  const accountsById = Object.fromEntries(accounts.map((acct) => [acct.id, acct]));

  return (
    <div className="space-y-8">
      <div>
        <h1 className="text-xl font-semibold tracking-tight text-slate-900">Chart of Accounts (T-Accounts)</h1>
        <p className="mt-1 text-sm text-slate-600">
          Normal balance enforcement across assets, liabilities, equity, revenue, and chargeback expense accounts.
        </p>
      </div>

      <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
        {accounts.map((account) => (
          <TAccountCard key={account.id} account={account} recentLines={recentLines} />
        ))}
      </div>

      <JournalEntryTable
        entries={entries}
        accountsById={accountsById}
        chainValid={report.hashChain.valid}
      />
    </div>
  );
}
