import { suite } from 'uvu';
import * as assert from 'uvu/assert';
import { createLedgerDatabase } from '../src/db/client';
import { computeRequestFingerprint, executeIdempotent } from '../src/ledger/idempotency';
import { IdempotencyConflictError, IdempotencyInFlightError } from '../src/ledger/types';

export const idempotencySuite = suite('idempotency');

idempotencySuite('computes identical fingerprints regardless of object key order', () => {
  const a = computeRequestFingerprint('payment:capture', {
    amount: 5000,
    nested: { z: 1, a: 2 },
    paymentId: 'pay_123',
  });
  const b = computeRequestFingerprint('payment:capture', {
    paymentId: 'pay_123',
    nested: { a: 2, z: 1 },
    amount: 5000,
  });
  assert.is(a, b);
});

idempotencySuite('replays stored response without re-running handler', async () => {
  const db = await createLedgerDatabase();
  let executions = 0;

  const first = await executeIdempotent(
    db,
    { key: 'req-capture-100', operation: 'payment:capture', payload: { paymentId: 'pay_1', amount: 4200 } },
    () => {
      executions += 1;
      return { captured: 4200, seq: executions };
    }
  );

  const retry = await executeIdempotent(
    db,
    { key: 'req-capture-100', operation: 'payment:capture', payload: { amount: 4200, paymentId: 'pay_1' } },
    () => {
      executions += 1;
      return { captured: 4200, seq: executions };
    }
  );

  assert.is(executions, 1);
  assert.is(first.replayed, false);
  assert.is(retry.replayed, true);
  assert.equal(retry.body, { captured: 4200, seq: 1 });
  db.close();
});

idempotencySuite('throws 409 IdempotencyConflictError on mutated payload or operation', async () => {
  const db = await createLedgerDatabase();

  await executeIdempotent(
    db,
    { key: 'req-refund-200', operation: 'payment:refund', payload: { paymentId: 'pay_9', amount: 1500 } },
    () => ({ ok: true })
  );

  let caughtPayloadConflict = false;
  try {
    await executeIdempotent(
      db,
      { key: 'req-refund-200', operation: 'payment:refund', payload: { paymentId: 'pay_9', amount: 1800 } },
      () => ({ ok: true })
    );
  } catch (err) {
    caughtPayloadConflict = err instanceof IdempotencyConflictError && err.httpStatus === 409;
  }
  assert.is(caughtPayloadConflict, true);

  let caughtOpConflict = false;
  try {
    await executeIdempotent(
      db,
      { key: 'req-refund-200', operation: 'payment:settle', payload: { paymentId: 'pay_9', amount: 1500 } },
      () => ({ ok: true })
    );
  } catch (err) {
    caughtOpConflict = err instanceof IdempotencyConflictError && err.httpStatus === 409;
  }
  assert.is(caughtOpConflict, true);
  db.close();
});

idempotencySuite('blocks concurrent duplicate in-flight keys', async () => {
  const db = await createLedgerDatabase();

  let releaseFirst!: () => void;
  const gate = new Promise<void>((resolve) => {
    releaseFirst = resolve;
  });

  const firstPromise = executeIdempotent(
    db,
    { key: 'req-inflight-300', operation: 'payment:authorize', payload: { paymentId: 'pay_3' } },
    async () => {
      await gate;
      return { status: 'authorized' };
    }
  );

  let caughtInFlight = false;
  try {
    await executeIdempotent(
      db,
      { key: 'req-inflight-300', operation: 'payment:authorize', payload: { paymentId: 'pay_3' } },
      () => ({ status: 'duplicate' })
    );
  } catch (err) {
    caughtInFlight = err instanceof IdempotencyInFlightError && err.httpStatus === 409;
  }

  assert.is(caughtInFlight, true);
  releaseFirst();
  const resolved = await firstPromise;
  assert.is(resolved.replayed, false);
  assert.equal(resolved.body, { status: 'authorized' });
  db.close();
});

idempotencySuite('clears lock if handler throws so valid retry can succeed', async () => {
  const db = await createLedgerDatabase();
  let attempt = 0;

  let failed = false;
  try {
    await executeIdempotent(
      db,
      { key: 'req-retry-400', operation: 'payment:settle', payload: { paymentId: 'pay_4' } },
      () => {
        attempt += 1;
        throw new Error('transient downstream timeout');
      }
    );
  } catch {
    failed = true;
  }
  assert.is(failed, true);

  const succeeded = await executeIdempotent(
    db,
    { key: 'req-retry-400', operation: 'payment:settle', payload: { paymentId: 'pay_4' } },
    () => {
      attempt += 1;
      return { settled: true };
    }
  );

  assert.is(attempt, 2);
  assert.is(succeeded.replayed, false);
  assert.equal(succeeded.body, { settled: true });
  db.close();
});
