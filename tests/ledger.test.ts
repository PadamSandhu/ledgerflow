import { suite } from 'uvu';
import * as assert from 'uvu/assert';
import { createLedgerDatabase } from '../src/db/client';
import { createAccount, ensureChartOfAccounts, getAccountById } from '../src/ledger/accounts';
import { postJournalEntry } from '../src/ledger/engine';
import { runReconciliation } from '../src/ledger/reconcile';
import {
  CurrencyMismatchError,
  OverdraftError,
  UnbalancedJournalError,
  VersionConflictError,
} from '../src/ledger/types';

export const ledgerSuite = suite('ledger-core');

ledgerSuite('posts balanced double-entry journal and updates normal balances', async () => {
  const db = await createLedgerDatabase();
  const cash = createAccount(db, { code: '1001', name: 'Operating Cash', type: 'asset', currency: 'USD' });
  const equity = createAccount(db, { code: '3001', name: 'Owner Capital', type: 'equity', currency: 'USD' });

  const entry = postJournalEntry(db, {
    reference: 'cap_001',
    description: 'Initial operating capital injection',
    currency: 'USD',
    lines: [
      { accountId: cash.id, side: 'debit', amount: 500000 },
      { accountId: equity.id, side: 'credit', amount: 500000 },
    ],
  });

  assert.is(entry.sequence, 1);
  assert.is(entry.lines.length, 2);
  assert.is(getAccountById(db, cash.id).postedBalance, 500000);
  assert.is(getAccountById(db, equity.id).postedBalance, 500000);

  const report = runReconciliation(db);
  assert.is(report.isBalanced, true);
  assert.is(report.totalDebits, 500000);
  assert.is(report.totalCredits, 500000);
  assert.is(report.hashChain.valid, true);
  db.close();
});

ledgerSuite('rejects unbalanced journal entries and <2 lines or non-positive amounts', async () => {
  const db = await createLedgerDatabase();
  const coa = ensureChartOfAccounts(db, 'USD');

  assert.throws(
    () =>
      postJournalEntry(db, {
        reference: 'bad_unbalanced',
        description: 'Mismatched debit and credit',
        currency: 'USD',
        lines: [
          { accountId: coa['1000'].id, side: 'debit', amount: 1000 },
          { accountId: coa['2000'].id, side: 'credit', amount: 900 },
        ],
      }),
    (err: unknown) => err instanceof UnbalancedJournalError
  );

  assert.throws(
    () =>
      postJournalEntry(db, {
        reference: 'bad_single',
        description: 'Single line',
        currency: 'USD',
        lines: [{ accountId: coa['1000'].id, side: 'debit', amount: 1000 }],
      }),
    (err: unknown) => err instanceof UnbalancedJournalError
  );

  assert.throws(() =>
    postJournalEntry(db, {
      reference: 'bad_zero',
      description: 'Zero amount',
      currency: 'USD',
      lines: [
        { accountId: coa['1000'].id, side: 'debit', amount: 0 },
        { accountId: coa['2000'].id, side: 'credit', amount: 0 },
      ],
    })
  );

  db.close();
});

ledgerSuite('enforces overdraft prevention when allowNegative is false', async () => {
  const db = await createLedgerDatabase();
  const clearing = createAccount(db, { code: '1000', name: 'Clearing', type: 'asset', currency: 'USD' });
  const payable = createAccount(db, { code: '2000', name: 'Merchant Payable', type: 'liability', currency: 'USD' });

  postJournalEntry(db, {
    reference: 'seed_01',
    description: 'Fund clearing',
    currency: 'USD',
    lines: [
      { accountId: clearing.id, side: 'debit', amount: 2500 },
      { accountId: payable.id, side: 'credit', amount: 2500 },
    ],
  });

  assert.throws(
    () =>
      postJournalEntry(db, {
        reference: 'overdraft_01',
        description: 'Attempt excessive debit on payable',
        currency: 'USD',
        lines: [
          { accountId: payable.id, side: 'debit', amount: 3000 },
          { accountId: clearing.id, side: 'credit', amount: 3000 },
        ],
      }),
    (err: unknown) => err instanceof OverdraftError
  );

  assert.is(getAccountById(db, clearing.id).postedBalance, 2500);
  assert.is(getAccountById(db, payable.id).postedBalance, 2500);
  db.close();
});

ledgerSuite('rejects mixed currency without fxPair and supports explicit FX clearing pair', async () => {
  const db = await createLedgerDatabase();
  const usdCoa = ensureChartOfAccounts(db, 'USD');
  const eurCoa = ensureChartOfAccounts(db, 'EUR');

  assert.throws(
    () =>
      postJournalEntry(db, {
        reference: 'fx_bad',
        description: 'Implicit mixed currency',
        currency: 'USD',
        lines: [
          { accountId: usdCoa['1000'].id, side: 'debit', amount: 1000 },
          { accountId: eurCoa['2000'].id, side: 'credit', amount: 1000 },
        ],
      }),
    (err: unknown) => err instanceof CurrencyMismatchError
  );

  postJournalEntry(db, {
    reference: 'fx_seed_usd',
    description: 'Seed USD clearing',
    currency: 'USD',
    lines: [
      { accountId: usdCoa['1000'].id, side: 'debit', amount: 10000 },
      { accountId: usdCoa['3000'].id, side: 'credit', amount: 10000 },
    ],
  });

  const fxEntry = postJournalEntry(db, {
    reference: 'fx_conv_01',
    description: 'Convert 100 USD to 92 EUR via FX clearing pair',
    currency: 'USD',
    fxPair: {
      sourceCurrency: 'USD',
      targetCurrency: 'EUR',
      sourceClearingAccountId: usdCoa['1040'].id,
      targetClearingAccountId: eurCoa['2040'].id,
    },
    lines: [
      { accountId: usdCoa['1040'].id, side: 'debit', amount: 10000, currency: 'USD' },
      { accountId: usdCoa['1000'].id, side: 'credit', amount: 10000, currency: 'USD' },
      { accountId: eurCoa['1000'].id, side: 'debit', amount: 9200, currency: 'EUR' },
      { accountId: eurCoa['2040'].id, side: 'credit', amount: 9200, currency: 'EUR' },
    ],
  });

  assert.is(fxEntry.lines.length, 4);
  const report = runReconciliation(db);
  assert.is(report.isBalanced, true);
  assert.is(report.currencyTotals.USD.debits, 20000);
  assert.is(report.currencyTotals.EUR.debits, 9200);
  db.close();
});

ledgerSuite('rejects stale optimistic account version', async () => {
  const db = await createLedgerDatabase();
  const coa = ensureChartOfAccounts(db, 'USD');

  postJournalEntry(db, {
    reference: 'v_01',
    description: 'First posting',
    currency: 'USD',
    lines: [
      { accountId: coa['1000'].id, side: 'debit', amount: 500 },
      { accountId: coa['3000'].id, side: 'credit', amount: 500 },
    ],
  });

  assert.throws(
    () =>
      postJournalEntry(db, {
        reference: 'v_02',
        description: 'Stale expected version',
        currency: 'USD',
        expectedVersions: { [coa['1000'].id]: 1 },
        lines: [
          { accountId: coa['1000'].id, side: 'debit', amount: 500 },
          { accountId: coa['3000'].id, side: 'credit', amount: 500 },
        ],
      }),
    (err: unknown) => err instanceof VersionConflictError
  );

  db.close();
});

ledgerSuite('detects SHA-256 hash-chain tampering and cached account drift', async () => {
  const db = await createLedgerDatabase();
  const coa = ensureChartOfAccounts(db, 'USD');

  const e1 = postJournalEntry(db, {
    reference: 'tamper_1',
    description: 'Legitimate entry 1',
    currency: 'USD',
    lines: [
      { accountId: coa['1000'].id, side: 'debit', amount: 4000 },
      { accountId: coa['3000'].id, side: 'credit', amount: 4000 },
    ],
  });

  postJournalEntry(db, {
    reference: 'tamper_2',
    description: 'Legitimate entry 2',
    currency: 'USD',
    lines: [
      { accountId: coa['1000'].id, side: 'debit', amount: 1500 },
      { accountId: coa['3000'].id, side: 'credit', amount: 1500 },
    ],
  });

  assert.is(runReconciliation(db).isBalanced, true);

  db.raw.run(`UPDATE ledger_lines SET amount = 4500 WHERE journal_entry_id = '${e1.id}'`);
  const tamperedReport = runReconciliation(db);
  assert.is(tamperedReport.isBalanced, false);
  assert.is(tamperedReport.hashChain.valid, false);
  assert.is(tamperedReport.hashChain.brokenAtSequence, 1);
  assert.ok(tamperedReport.accountMismatches.length > 0);
  db.close();
});

ledgerSuite('detects broken prevHash link at later sequence in journal chain', async () => {
  const db = await createLedgerDatabase();
  const coa = ensureChartOfAccounts(db, 'USD');

  postJournalEntry(db, {
    reference: 'chain_1',
    description: 'Entry 1',
    currency: 'USD',
    lines: [
      { accountId: coa['1000'].id, side: 'debit', amount: 1000 },
      { accountId: coa['3000'].id, side: 'credit', amount: 1000 },
    ],
  });

  const e2 = postJournalEntry(db, {
    reference: 'chain_2',
    description: 'Entry 2',
    currency: 'USD',
    lines: [
      { accountId: coa['1000'].id, side: 'debit', amount: 2000 },
      { accountId: coa['3000'].id, side: 'credit', amount: 2000 },
    ],
  });

  db.raw.run(`UPDATE journal_entries SET prev_hash = '${'a'.repeat(64)}' WHERE id = '${e2.id}'`);
  const report = runReconciliation(db);
  assert.is(report.isBalanced, false);
  assert.is(report.hashChain.valid, false);
  assert.is(report.hashChain.brokenAtSequence, 2);
  db.close();
});
