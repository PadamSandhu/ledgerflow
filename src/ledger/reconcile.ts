import { asc } from 'drizzle-orm';
import { LedgerDatabase } from '../db/client';
import { accounts, journalEntries, ledgerLines } from '../db/schema';
import { computeBalanceDelta } from './accounts';
import { verifyHashChain } from './hash-chain';
import {
  AccountReconciliationMismatch,
  JournalEntryWithLines,
  LedgerLineRecord,
  ReconciliationReport,
} from './types';

export function runReconciliation(ledgerDb: LedgerDatabase): ReconciliationReport {
  const allAccounts = ledgerDb.db.select().from(accounts).orderBy(asc(accounts.code)).all();
  const allEntries = ledgerDb.db.select().from(journalEntries).orderBy(asc(journalEntries.sequence)).all();
  const allLines = ledgerDb.db.select().from(ledgerLines).all();

  const linesByEntry = new Map<string, LedgerLineRecord[]>();
  const computedByAccount = new Map<string, { posted: number; pending: number }>();
  const currencyTotals: Record<
    string,
    { debits: number; credits: number; pendingDebits: number; pendingCredits: number }
  > = {};

  for (const account of allAccounts) {
    computedByAccount.set(account.id, { posted: 0, pending: 0 });
  }

  let totalDebits = 0;
  let totalCredits = 0;
  let totalPendingDebits = 0;
  let totalPendingCredits = 0;

  const accountMap = new Map(allAccounts.map((a) => [a.id, a]));

  for (const line of allLines) {
    const entryBucket = linesByEntry.get(line.journalEntryId) ?? [];
    entryBucket.push(line);
    linesByEntry.set(line.journalEntryId, entryBucket);

    if (!currencyTotals[line.currency]) {
      currencyTotals[line.currency] = { debits: 0, credits: 0, pendingDebits: 0, pendingCredits: 0 };
    }

    if (line.entryKind === 'posted') {
      if (line.side === 'debit') {
        totalDebits += line.amount;
        currencyTotals[line.currency].debits += line.amount;
      } else {
        totalCredits += line.amount;
        currencyTotals[line.currency].credits += line.amount;
      }
    } else {
      if (line.side === 'debit') {
        totalPendingDebits += line.amount;
        currencyTotals[line.currency].pendingDebits += line.amount;
      } else {
        totalPendingCredits += line.amount;
        currencyTotals[line.currency].pendingCredits += line.amount;
      }
    }

    const account = accountMap.get(line.accountId);
    if (account) {
      const totals = computedByAccount.get(account.id)!;
      const delta = computeBalanceDelta(account.normalSide, line.side, line.amount);
      if (line.entryKind === 'posted') {
        totals.posted += delta;
      } else {
        totals.pending += delta;
      }
    }
  }

  const accountMismatches: AccountReconciliationMismatch[] = [];
  for (const account of allAccounts) {
    const computed = computedByAccount.get(account.id) ?? { posted: 0, pending: 0 };
    if (account.postedBalance !== computed.posted || account.pendingBalance !== computed.pending) {
      accountMismatches.push({
        accountId: account.id,
        code: account.code,
        cachedPosted: account.postedBalance,
        computedPosted: computed.posted,
        cachedPending: account.pendingBalance,
        computedPending: computed.pending,
      });
    }
  }

  const entriesWithLines: JournalEntryWithLines[] = allEntries.map((entry) => ({
    ...entry,
    lines: linesByEntry.get(entry.id) ?? [],
  }));

  const hashChain = verifyHashChain(entriesWithLines);
  const currenciesBalanced = Object.values(currencyTotals).every(
    (bucket) => bucket.debits === bucket.credits && bucket.pendingDebits === bucket.pendingCredits
  );

  const isBalanced =
    totalDebits === totalCredits &&
    totalPendingDebits === totalPendingCredits &&
    currenciesBalanced &&
    accountMismatches.length === 0 &&
    hashChain.valid;

  return {
    isBalanced,
    totalDebits,
    totalCredits,
    totalPendingDebits,
    totalPendingCredits,
    currencyTotals,
    accountCount: allAccounts.length,
    entryCount: allEntries.length,
    lineCount: allLines.length,
    accountMismatches,
    hashChain,
    checkedAt: new Date().toISOString(),
  };
}
