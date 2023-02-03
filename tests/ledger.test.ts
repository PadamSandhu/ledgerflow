import { suite } from 'uvu';
import * as assert from 'uvu/assert';
import { createRawLedgerDatabase } from '../src/db/client';
import { createAccount, ensureChartOfAccounts } from '../src/ledger/accounts';
import { postJournalEntry } from '../src/ledger/engine';
import { runReconciliation } from '../src/ledger/reconcile';
import { OverdraftError, UnbalancedJournalError, VersionConflictError } from '../src/ledger/types';

export const ledgerSuite = suite('ledger-core');

ledgerSuite('posts balanced double-entry journal and checks trial balance', async () => {
  const db = await createRawLedgerDatabase();
  const cash = createAccount(db, { code: '1001', name: 'Operating Cash', type: 'asset', currency: 'USD' });
  const equity = createAccount(db, { code: '3001', name: 'Owner Capital', type: 'equity', currency: 'USD' });

  const entry = postJournalEntry(db, {
    reference: 'cap_001',
    description: 'Initial operating capital',
    currency: 'USD',
    lines: [
      { accountId: cash.id, side: 'debit', amount: 500000 },
      { accountId: equity.id, side: 'credit', amount: 500000 },
    ],
  });

  assert.is(entry.sequence, 1);
  assert.is(runReconciliation(db).isBalanced, true);
  db.close();
});

ledgerSuite('rejects unbalanced journal entries', async () => {
  const db = await createRawLedgerDatabase();
  const coa = ensureChartOfAccounts(db, 'USD');

  assert.throws(
    () =>
      postJournalEntry(db, {
        reference: 'bad_001',
        description: 'Unbalanced entry',
        currency: 'USD',
        lines: [
          { accountId: coa['1000'].id, side: 'debit', amount: 1000 },
          { accountId: coa['2000'].id, side: 'credit', amount: 900 },
        ],
      }),
    (err: unknown) => err instanceof UnbalancedJournalError
  );
  db.close();
});

ledgerSuite('blocks overdraft when allowNegative is false', async () => {
  const db = await createRawLedgerDatabase();
  const coa = ensureChartOfAccounts(db, 'USD');
  assert.throws(
    () =>
      postJournalEntry(db, {
        reference: 'overdraft_01',
        description: 'Attempt negative balance',
        currency: 'USD',
        lines: [
          { accountId: coa['2000'].id, side: 'debit', amount: 500 },
          { accountId: coa['1000'].id, side: 'credit', amount: 500 },
        ],
      }),
    (err: unknown) => err instanceof OverdraftError
  );
  db.close();
});

ledgerSuite('rejects stale expected account version', async () => {
  const db = await createRawLedgerDatabase();
  const coa = ensureChartOfAccounts(db, 'USD');
  assert.throws(
    () =>
      postJournalEntry(db, {
        reference: 'stale_01',
        description: 'Wrong version',
        currency: 'USD',
        expectedVersions: { [coa['1000'].id]: 99 },
        lines: [
          { accountId: coa['1000'].id, side: 'debit', amount: 500 },
          { accountId: coa['3000'].id, side: 'credit', amount: 500 },
        ],
      }),
    (err: unknown) => err instanceof VersionConflictError
  );
  db.close();
});

ledgerSuite('detects journal line tampering via reconciliation hash check', async () => {
  const db = await createRawLedgerDatabase();
  const coa = ensureChartOfAccounts(db, 'USD');
  const e1 = postJournalEntry(db, {
    reference: 'tamper_1',
    description: 'Valid entry',
    currency: 'USD',
    lines: [
      { accountId: coa['1000'].id, side: 'debit', amount: 4000 },
      { accountId: coa['3000'].id, side: 'credit', amount: 4000 },
    ],
  });
  db.raw.run(`UPDATE ledger_lines SET amount = 4500 WHERE journal_entry_id = '${e1.id}'`);
  const report = runReconciliation(db);
  assert.is(report.isBalanced, false);
  assert.is(report.hashChain.valid, false);
  db.close();
});
