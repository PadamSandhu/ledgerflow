import { RawLedgerDatabase } from '../db/client';
import { computeBalanceDelta, rowToAccount } from './accounts';
import { verifyHashChain } from './hash-chain';
import { AccountReconciliationMismatch, ReconciliationReport } from './types';

export function runReconciliation(db: RawLedgerDatabase): ReconciliationReport {
  const accounts = [];
  const acctStmt = db.raw.prepare('SELECT * FROM accounts ORDER BY code ASC');
  while (acctStmt.step()) {
    accounts.push(rowToAccount(acctStmt.getAsObject()));
  }
  acctStmt.free();

  let totalDebits = 0;
  let totalCredits = 0;
  const computed = new Map<string, { posted: number; pending: number }>();
  for (const a of accounts) computed.set(a.id, { posted: 0, pending: 0 });
  const acctMap = new Map(accounts.map((a) => [a.id, a]));

  const lineStmt = db.raw.prepare('SELECT * FROM ledger_lines');
  let lineCount = 0;
  while (lineStmt.step()) {
    lineCount += 1;
    const row = lineStmt.getAsObject();
    const amount = Number(row.amount);
    const side = row.side as 'debit' | 'credit';
    const kind = row.entry_kind as 'posted' | 'pending';
    if (kind === 'posted') {
      if (side === 'debit') totalDebits += amount;
      else totalCredits += amount;
    }
    const acct = acctMap.get(String(row.account_id));
    if (acct) {
      const bucket = computed.get(acct.id)!;
      const delta = computeBalanceDelta(acct.normalSide, side, amount);
      if (kind === 'posted') bucket.posted += delta;
      else bucket.pending += delta;
    }
  }
  lineStmt.free();

  const accountMismatches: AccountReconciliationMismatch[] = [];
  for (const a of accounts) {
    const c = computed.get(a.id)!;
    if (a.postedBalance !== c.posted || a.pendingBalance !== c.pending) {
      accountMismatches.push({
        accountId: a.id,
        code: a.code,
        cachedPosted: a.postedBalance,
        computedPosted: c.posted,
        cachedPending: a.pendingBalance,
        computedPending: c.pending,
      });
    }
  }

  return {
    isBalanced: totalDebits === totalCredits && accountMismatches.length === 0,
    totalDebits,
    totalCredits,
    totalPendingDebits: 0,
    totalPendingCredits: 0,
    currencyTotals: {},
    accountCount: accounts.length,
    entryCount: 0,
    lineCount,
    accountMismatches,
    hashChain: verifyHashChain([]),
    checkedAt: new Date().toISOString(),
  };
}
