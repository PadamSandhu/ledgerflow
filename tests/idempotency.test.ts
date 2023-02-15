import { suite } from 'uvu';
import * as assert from 'uvu/assert';
import { createRawLedgerDatabase } from '../src/db/client';
import { computeRequestFingerprint, executeIdempotent } from '../src/ledger/idempotency';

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
