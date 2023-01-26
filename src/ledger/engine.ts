import crypto from 'crypto';
import { RawLedgerDatabase } from '../db/client';
import { assertSafeMinorAmount, assertValidCurrency, computeBalanceDelta, rowToAccount } from './accounts';
import { computeEntryHash, GENESIS_HASH } from './hash-chain';
import { CurrencyMismatchError, JournalEntryWithLines, LedgerAccount, LedgerError, LedgerLineRecord, OverdraftError, PostJournalRequest, UnbalancedJournalError, VersionConflictError } from './types';

export function postJournalEntry(db: RawLedgerDatabase, request: PostJournalRequest): JournalEntryWithLines {
  if (!request.lines || request.lines.length < 2) {
    throw new UnbalancedJournalError('Journal entry must contain at least 2 lines');
  }
  const currency = assertValidCurrency(request.currency);
  const entryKind = request.entryKind ?? 'posted';
  const postedAt = request.postedAt ?? new Date().toISOString();
  const entryId = request.id ?? `je_${crypto.randomUUID()}`;

  let debits = 0;
  let credits = 0;
  for (const line of request.lines) {
    assertSafeMinorAmount(line.amount);
    if (!request.fxPair && line.currency && assertValidCurrency(line.currency) !== currency) {
      throw new CurrencyMismatchError('Mixed currency requires fxPair');
    }
    if (line.side === 'debit') debits += line.amount;
    else credits += line.amount;
  }
  if (debits !== credits) {
    throw new UnbalancedJournalError(`Debits (${debits}) do not equal credits (${credits})`);
  }

  return db.transaction(() => {
    const accountMap = new Map<string, LedgerAccount>();
    for (const line of request.lines) {
      if (!accountMap.has(line.accountId)) {
        const stmt = db.raw.prepare('SELECT * FROM accounts WHERE id = ?');
        stmt.bind([line.accountId]);
        if (!stmt.step()) {
          stmt.free();
          throw new LedgerError(`Account not found: ${line.accountId}`, 'ACCOUNT_NOT_FOUND', 404);
        }
        accountMap.set(line.accountId, rowToAccount(stmt.getAsObject()));
        stmt.free();
      }
    }

    if (request.expectedVersions) {
      for (const [acctId, expected] of Object.entries(request.expectedVersions)) {
        const acct = accountMap.get(acctId);
        if (acct && acct.version !== expected) {
          throw new VersionConflictError(`Version conflict on ${acct.code}`);
        }
      }
    }

    const deltas = new Map<string, number>();
    for (const line of request.lines) {
      const acct = accountMap.get(line.accountId)!;
      deltas.set(acct.id, (deltas.get(acct.id) ?? 0) + computeBalanceDelta(acct.normalSide, line.side, line.amount));
    }
    for (const [acctId, delta] of deltas.entries()) {
      const acct = accountMap.get(acctId)!;
      const projected = (entryKind === 'posted' ? acct.postedBalance : acct.pendingBalance) + delta;
      if (!acct.allowNegative && projected < 0) {
        throw new OverdraftError(`Overdraft rejected for ${acct.code}`);
      }
    }

    const seqStmt = db.raw.prepare('SELECT sequence, entry_hash FROM journal_entries ORDER BY sequence DESC LIMIT 1');
    let nextSequence = 1;
    let prevHash = GENESIS_HASH;
    if (seqStmt.step()) {
      const top = seqStmt.getAsObject();
      nextSequence = Number(top.sequence) + 1;
      prevHash = String(top.entry_hash);
    }
    seqStmt.free();

    const lines: LedgerLineRecord[] = request.lines.map((line) => ({
      id: `ll_${crypto.randomUUID()}`,
      journalEntryId: entryId,
      accountId: line.accountId,
      side: line.side,
      amount: line.amount,
      currency,
      entryKind,
      createdAt: postedAt,
    }));

    const entryHash = computeEntryHash({
      id: entryId,
      sequence: nextSequence,
      reference: request.reference,
      description: request.description,
      currency,
      entryKind,
      postedAt,
      prevHash,
      lines: lines.map((l) => ({ accountId: l.accountId, side: l.side, amount: l.amount, currency: l.currency, entryKind })),
    });

    db.raw.run(
      'INSERT INTO journal_entries (id, sequence, reference, description, currency, entry_kind, prev_hash, entry_hash, posted_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
      [entryId, nextSequence, request.reference, request.description, currency, entryKind, prevHash, entryHash, postedAt]
    );

    for (const line of lines) {
      db.raw.run(
        'INSERT INTO ledger_lines (id, journal_entry_id, account_id, side, amount, currency, entry_kind, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
        [line.id, entryId, line.accountId, line.side, line.amount, line.currency, entryKind, postedAt]
      );
      const acct = accountMap.get(line.accountId)!;
      const delta = computeBalanceDelta(acct.normalSide, line.side, line.amount);
      if (entryKind === 'posted') acct.postedBalance += delta;
      else acct.pendingBalance += delta;
      db.raw.run(
        'UPDATE accounts SET posted_balance = ?, pending_balance = ?, version = version + 1, updated_at = ? WHERE id = ?',
        [acct.postedBalance, acct.pendingBalance, postedAt, acct.id]
      );
    }

    return { id: entryId, sequence: nextSequence, reference: request.reference, description: request.description, currency, entryKind, prevHash, entryHash, postedAt, lines };
  });
}

export function listJournalEntries(db: RawLedgerDatabase, limit = 100): JournalEntryWithLines[] {
  const entries: JournalEntryWithLines[] = [];
  const stmt = db.raw.prepare('SELECT * FROM journal_entries ORDER BY sequence DESC LIMIT ?');
  stmt.bind([limit]);
  while (stmt.step()) {
    const r = stmt.getAsObject();
    entries.push({
      id: String(r.id),
      sequence: Number(r.sequence),
      reference: String(r.reference),
      description: String(r.description),
      currency: String(r.currency),
      entryKind: r.entry_kind as 'posted' | 'pending',
      prevHash: String(r.prev_hash),
      entryHash: String(r.entry_hash),
      postedAt: String(r.posted_at),
      lines: [],
    });
  }
  stmt.free();
  return entries;
}
