import crypto from 'crypto';
import { and, desc, eq, inArray, InferModel } from 'drizzle-orm';
import { LedgerDatabase } from '../db/client';
import { accounts, journalEntries, ledgerLines } from '../db/schema';
import { assertSafeMinorAmount, assertValidCurrency, computeBalanceDelta, mapAccountRow } from './accounts';
import { computeEntryHash, GENESIS_HASH } from './hash-chain';
import {
  CurrencyMismatchError,
  JournalEntryWithLines,
  LedgerAccount,
  LedgerError,
  LedgerLineRecord,
  OverdraftError,
  PostJournalRequest,
  UnbalancedJournalError,
  VersionConflictError,
} from './types';

function groupLinesByEntry(
  entryRows: InferModel<typeof journalEntries>[],
  lineRows: InferModel<typeof ledgerLines>[]
): JournalEntryWithLines[] {
  const byEntry = new Map<string, LedgerLineRecord[]>();
  for (const line of lineRows) {
    const existing = byEntry.get(line.journalEntryId) ?? [];
    existing.push(line);
    byEntry.set(line.journalEntryId, existing);
  }
  return entryRows.map((entry) => ({
    ...entry,
    lines: byEntry.get(entry.id) ?? [],
  }));
}

export function listJournalEntries(ledgerDb: LedgerDatabase, limit = 100): JournalEntryWithLines[] {
  const entryRows = ledgerDb.db
    .select()
    .from(journalEntries)
    .orderBy(desc(journalEntries.sequence))
    .limit(limit)
    .all();

  if (entryRows.length === 0) return [];
  const ids = entryRows.map((entry) => entry.id);
  const lineRows = ledgerDb.db
    .select()
    .from(ledgerLines)
    .where(inArray(ledgerLines.journalEntryId, ids))
    .all();

  return groupLinesByEntry(entryRows, lineRows);
}

export function getJournalEntriesByReference(
  ledgerDb: LedgerDatabase,
  reference: string
): JournalEntryWithLines[] {
  const entryRows = ledgerDb.db
    .select()
    .from(journalEntries)
    .where(eq(journalEntries.reference, reference))
    .orderBy(desc(journalEntries.sequence))
    .all();

  if (entryRows.length === 0) return [];
  const ids = entryRows.map((entry) => entry.id);
  const lineRows = ledgerDb.db
    .select()
    .from(ledgerLines)
    .where(inArray(ledgerLines.journalEntryId, ids))
    .all();

  return groupLinesByEntry(entryRows, lineRows);
}

export function postJournalEntry(ledgerDb: LedgerDatabase, request: PostJournalRequest): JournalEntryWithLines {
  if (!request.lines || request.lines.length < 2) {
    throw new UnbalancedJournalError('Journal entry must contain at least 2 lines');
  }

  const entryCurrency = assertValidCurrency(request.currency);
  const entryKind = request.entryKind ?? 'posted';
  const postedAt = request.postedAt ?? new Date().toISOString();
  const entryId = request.id ?? `je_${crypto.randomUUID()}`;

  for (let i = 0; i < request.lines.length; i += 1) {
    const line = request.lines[i];
    if (line.side !== 'debit' && line.side !== 'credit') {
      throw new LedgerError(`Invalid line side at index ${i}: ${String(line.side)}`, 'INVALID_SIDE', 400);
    }
    assertSafeMinorAmount(line.amount, `lines[${i}].amount`);
    if (line.currency) {
      assertValidCurrency(line.currency);
    }
  }

  return ledgerDb.transaction((tx) => {
    const uniqueAccountIds = Array.from(new Set(request.lines.map((line) => line.accountId)));
    const accountRows = tx.select().from(accounts).where(inArray(accounts.id, uniqueAccountIds)).all();
    const accountMap = new Map<string, LedgerAccount>();
    for (const row of accountRows) {
      accountMap.set(row.id, mapAccountRow(row));
    }

    for (const accountId of uniqueAccountIds) {
      if (!accountMap.has(accountId)) {
        throw new LedgerError(`Referenced account not found: ${accountId}`, 'ACCOUNT_NOT_FOUND', 404);
      }
    }

    if (request.expectedVersions) {
      for (const [accountId, expectedVersion] of Object.entries(request.expectedVersions)) {
        const account = accountMap.get(accountId);
        if (account && account.version !== expectedVersion) {
          throw new VersionConflictError(
            `Version conflict for account ${account.code}: expected ${expectedVersion}, got ${account.version}`
          );
        }
      }
    }

    const currencyBuckets = new Map<string, { debits: number; credits: number }>();
    const resolvedLines: Array<{
      account: LedgerAccount;
      side: 'debit' | 'credit';
      amount: number;
      currency: string;
    }> = [];

    for (const line of request.lines) {
      const account = accountMap.get(line.accountId)!;
      const lineCurrency = line.currency ? assertValidCurrency(line.currency) : account.currency;

      if (lineCurrency !== account.currency) {
        throw new CurrencyMismatchError(
          `Line currency ${lineCurrency} does not match account ${account.code} currency ${account.currency}`
        );
      }

      if (!request.fxPair && lineCurrency !== entryCurrency) {
        throw new CurrencyMismatchError(
          `Mixed currency ${lineCurrency} in ${entryCurrency} journal entry without explicit fxPair`
        );
      }

      if (request.fxPair) {
        const allowed = [
          assertValidCurrency(request.fxPair.sourceCurrency),
          assertValidCurrency(request.fxPair.targetCurrency),
        ];
        if (!allowed.includes(lineCurrency)) {
          throw new CurrencyMismatchError(`Line currency ${lineCurrency} is outside configured fxPair`);
        }
      }

      const bucket = currencyBuckets.get(lineCurrency) ?? { debits: 0, credits: 0 };
      if (line.side === 'debit') {
        bucket.debits += line.amount;
      } else {
        bucket.credits += line.amount;
      }
      currencyBuckets.set(lineCurrency, bucket);

      resolvedLines.push({
        account,
        side: line.side,
        amount: line.amount,
        currency: lineCurrency,
      });
    }

    if (request.fxPair) {
      const hasSourceClearing = resolvedLines.some(
        (line) => line.account.id === request.fxPair!.sourceClearingAccountId
      );
      const hasTargetClearing = resolvedLines.some(
        (line) => line.account.id === request.fxPair!.targetClearingAccountId
      );
      if (!hasSourceClearing || !hasTargetClearing) {
        throw new CurrencyMismatchError('FX clearing journal entry must post through both FX clearing accounts');
      }
    }

    for (const [currency, totals] of currencyBuckets.entries()) {
      if (totals.debits !== totals.credits) {
        throw new UnbalancedJournalError(
          `Unbalanced ${currency} journal entry: debits (${totals.debits}) !== credits (${totals.credits})`
        );
      }
    }

    const pendingDeltas = new Map<string, { postedDelta: number; pendingDelta: number }>();
    for (const line of resolvedLines) {
      const delta = computeBalanceDelta(line.account.normalSide, line.side, line.amount);
      const current = pendingDeltas.get(line.account.id) ?? { postedDelta: 0, pendingDelta: 0 };
      if (entryKind === 'posted') {
        current.postedDelta += delta;
      } else {
        current.pendingDelta += delta;
      }
      pendingDeltas.set(line.account.id, current);
    }

    for (const [accountId, deltas] of pendingDeltas.entries()) {
      const account = accountMap.get(accountId)!;
      const nextPosted = account.postedBalance + deltas.postedDelta;
      const nextPending = account.pendingBalance + deltas.pendingDelta;

      if (!account.allowNegative) {
        if (nextPosted < 0 || nextPending < 0) {
          throw new OverdraftError(
            `Overdraft rejected for account ${account.code} (${account.currency}): resulting balance (${nextPosted} posted / ${nextPending} pending) cannot be negative`
          );
        }
      }
    }

    const latest = tx
      .select()
      .from(journalEntries)
      .orderBy(desc(journalEntries.sequence))
      .limit(1)
      .all()[0];

    const nextSequence = latest ? latest.sequence + 1 : 1;
    const prevHash = latest ? latest.entryHash : GENESIS_HASH;

    const lineRecords: LedgerLineRecord[] = resolvedLines.map((line) => ({
      id: `ll_${crypto.randomUUID()}`,
      journalEntryId: entryId,
      accountId: line.account.id,
      side: line.side,
      amount: line.amount,
      currency: line.currency,
      entryKind,
      createdAt: postedAt,
    }));

    const entryHash = computeEntryHash({
      id: entryId,
      sequence: nextSequence,
      reference: request.reference,
      description: request.description,
      currency: entryCurrency,
      entryKind,
      postedAt,
      prevHash,
      lines: lineRecords.map((line) => ({
        accountId: line.accountId,
        side: line.side,
        amount: line.amount,
        currency: line.currency,
        entryKind: line.entryKind,
      })),
    });

    const entryRecord = {
      id: entryId,
      sequence: nextSequence,
      reference: request.reference,
      description: request.description,
      currency: entryCurrency,
      entryKind,
      prevHash,
      entryHash,
      postedAt,
    };

    tx.insert(journalEntries).values(entryRecord).run();
    tx.insert(ledgerLines).values(lineRecords).run();

    for (const [accountId, deltas] of pendingDeltas.entries()) {
      const account = accountMap.get(accountId)!;
      const nextPosted = account.postedBalance + deltas.postedDelta;
      const nextPending = account.pendingBalance + deltas.pendingDelta;

      const updated = tx
        .update(accounts)
        .set({
          postedBalance: nextPosted,
          pendingBalance: nextPending,
          version: account.version + 1,
          updatedAt: postedAt,
        })
        .where(and(eq(accounts.id, accountId), eq(accounts.version, account.version)))
        .returning()
        .all();

      if (updated.length === 0) {
        throw new VersionConflictError(`Concurrent update detected on account ${account.code}`);
      }
    }

    return {
      ...entryRecord,
      lines: lineRecords,
    };
  });
}
