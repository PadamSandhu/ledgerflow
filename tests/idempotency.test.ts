import { suite } from 'uvu';
import * as assert from 'uvu/assert';
import { createRawLedgerDatabase } from '../src/db/client';
import { computeRequestFingerprint, executeIdempotent } from '../src/ledger/idempotency';
import { IdempotencyConflictError, IdempotencyInFlightError } from '../src/ledger/types';

export const idempotencySuite = suite('idempotency');

idempotencySuite('computes identical fingerprints regardless of key order', () => {
  const a = computeRequestFingerprint('payment:capture', { amount: 5000, paymentId: 'pay_123' });
  const b = computeRequestFingerprint('payment:capture', { paymentId: 'pay_123', amount: 5000 });
  assert.is(a, b);
});

idempotencySuite('replays stored response without re-running handler', async () => {
  const db = await createRawLedgerDatabase();
  let runs = 0;
  const first = await executeIdempotent(db, { key: 'k-1', operation: 'payment:capture', payload: { amount: 4200 } }, () => {
    runs += 1;
    return { captured: 4200 };
  });
  const second = await executeIdempotent(db, { key: 'k-1', operation: 'payment:capture', payload: { amount: 4200 } }, () => {
    runs += 1;
    return { captured: 4200 };
  });
  assert.is(runs, 1);
  assert.is(first.replayed, false);
  assert.is(second.replayed, true);
  db.close();
});

idempotencySuite('throws 409 conflict on mutated payload', async () => {
  const db = await createRawLedgerDatabase();
  await executeIdempotent(db, { key: 'k-2', operation: 'payment:refund', payload: { amount: 1500 } }, () => ({ ok: true }));
  let caught = false;
  try {
    await executeIdempotent(db, { key: 'k-2', operation: 'payment:refund', payload: { amount: 1800 } }, () => ({ ok: true }));
  } catch (err) {
    caught = err instanceof IdempotencyConflictError && err.httpStatus === 409;
  }
  assert.is(caught, true);
  db.close();
});

idempotencySuite('blocks duplicate concurrent in-flight keys', async () => {
  const db = await createRawLedgerDatabase();
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  const p1 = executeIdempotent(db, { key: 'k-3', operation: 'payment:auth', payload: { id: 'p1' } }, async () => {
    await gate;
    return { ok: true };
  });
  let inFlightBlocked = false;
  try {
    await executeIdempotent(db, { key: 'k-3', operation: 'payment:auth', payload: { id: 'p1' } }, () => ({ ok: false }));
  } catch (err) {
    inFlightBlocked = err instanceof IdempotencyInFlightError;
  }
  assert.is(inFlightBlocked, true);
  release();
  await p1;
  db.close();
});
