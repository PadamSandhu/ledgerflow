import { suite } from 'uvu';
import * as assert from 'uvu/assert';
import { createRawLedgerDatabase } from '../src/db/client';
import { runReconciliation } from '../src/ledger/reconcile';
import { InvalidPaymentTransitionError } from '../src/ledger/types';
import { createPayment, transitionPayment } from '../src/payments/service';

export const paymentsSuite = suite('payments-state-machine');

paymentsSuite('executes full authorize capture settle refund lifecycle', async () => {
  const db = await createRawLedgerDatabase();
  const { payment } = await createPayment(db, {
    merchantId: 'merch_redwood',
    merchantName: 'Redwood Hardware Co',
    currency: 'USD',
    amount: 10000,
    feeBps: 250,
  });

  await transitionPayment(db, payment.id, { action: 'authorize' });
  await transitionPayment(db, payment.id, { action: 'capture', amount: 8000, finalCapture: true });
  await transitionPayment(db, payment.id, { action: 'settle' });
  const refunded = await transitionPayment(db, payment.id, { action: 'refund', amount: 4000 });
  assert.is(refunded.payment.status, 'refunded');
  assert.is(runReconciliation(db).isBalanced, true);
  db.close();
});

paymentsSuite('rejects refunding uncaptured authorization hold', async () => {
  const db = await createRawLedgerDatabase();
  const { payment } = await createPayment(db, {
    merchantId: 'merch_alder',
    merchantName: 'Alder Marine Supply',
    currency: 'USD',
    amount: 12000,
  });
  await transitionPayment(db, payment.id, { action: 'authorize' });
  let rejected = false;
  try {
    await transitionPayment(db, payment.id, { action: 'refund', amount: 1000 });
  } catch (err) {
    rejected = err instanceof InvalidPaymentTransitionError;
  }
  assert.is(rejected, true);
  db.close();
});

paymentsSuite('maintains balanced trial balance across mixed lifecycle runs', async () => {
  const db = await createRawLedgerDatabase();
  for (let i = 0; i < 10; i += 1) {
    const { payment } = await createPayment(db, {
      merchantId: `merch_${i}`,
      merchantName: `Merchant ${i}`,
      currency: i % 2 === 0 ? 'USD' : 'EUR',
      amount: 5000 + i * 500,
    });
    await transitionPayment(db, payment.id, { action: 'authorize' });
    await transitionPayment(db, payment.id, { action: 'capture' });
    await transitionPayment(db, payment.id, { action: 'settle' });
  }
  const report = runReconciliation(db);
  assert.is(report.isBalanced, true);
  assert.is(report.hashChain.valid, true);
  db.close();
});
