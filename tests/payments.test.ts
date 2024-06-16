import { suite } from 'uvu';
import * as assert from 'uvu/assert';
import { createLedgerDatabase } from '../src/db/client';
import { getAccountByCode, STANDARD_ACCOUNT_CODES } from '../src/ledger/accounts';
import { runReconciliation } from '../src/ledger/reconcile';
import { InvalidPaymentTransitionError } from '../src/ledger/types';
import { createPayment, transitionPayment } from '../src/payments/service';

export const paymentsSuite = suite('payments-state-machine');

paymentsSuite('executes partial captures, fee split, settlement, partial refund, dispute, and dispute_won', async () => {
  const db = await createLedgerDatabase();

  const created = await createPayment(db, {
    merchantId: 'merch_redwood',
    merchantName: 'Redwood Hardware Co',
    currency: 'USD',
    amount: 10000,
    feeBps: 250,
  });
  const paymentId = created.payment.id;

  const auth = await transitionPayment(db, paymentId, { action: 'authorize' });
  assert.is(auth.payment.status, 'authorized');
  assert.is(auth.payment.holdRemaining, 10000);
  assert.is(getAccountByCode(db, STANDARD_ACCOUNT_CODES.AUTH_HOLD_RECEIVABLE, 'USD').pendingBalance, 10000);

  const cap1 = await transitionPayment(db, paymentId, {
    action: 'capture',
    amount: 4000,
    finalCapture: false,
  });
  assert.is(cap1.payment.status, 'captured');
  assert.is(cap1.payment.capturedAmount, 4000);
  assert.is(cap1.payment.holdRemaining, 6000);
  assert.is(cap1.payment.platformFeeAmount, 100);

  const cap2 = await transitionPayment(db, paymentId, {
    action: 'capture',
    amount: 4000,
    finalCapture: true,
  });
  assert.is(cap2.payment.capturedAmount, 8000);
  assert.is(cap2.payment.holdRemaining, 0);
  assert.is(cap2.payment.platformFeeAmount, 200);
  assert.is(getAccountByCode(db, STANDARD_ACCOUNT_CODES.AUTH_HOLD_RECEIVABLE, 'USD').pendingBalance, 0);

  const settled = await transitionPayment(db, paymentId, { action: 'settle' });
  assert.is(settled.payment.status, 'settled');
  assert.is(settled.payment.settledAmount, 7800);
  assert.is(getAccountByCode(db, STANDARD_ACCOUNT_CODES.MERCHANT_PAYABLE, 'USD').postedBalance, 0);
  assert.is(getAccountByCode(db, STANDARD_ACCOUNT_CODES.SETTLEMENT_BANK_CLEARING, 'USD').postedBalance, 7800);

  const refunded = await transitionPayment(db, paymentId, {
    action: 'refund',
    amount: 4000,
    feePolicy: 'proportional',
  });
  assert.is(refunded.payment.status, 'refunded');
  assert.is(refunded.payment.refundedAmount, 4000);
  assert.is(refunded.payment.refundedFeeAmount, 100);

  const disputed = await transitionPayment(db, paymentId, {
    action: 'dispute',
    amount: 4000,
    disputeFee: 1500,
  });
  assert.is(disputed.payment.status, 'disputed');
  assert.is(getAccountByCode(db, STANDARD_ACCOUNT_CODES.CHARGEBACK_ESCROW_RESERVE, 'USD').postedBalance, 5500);

  const won = await transitionPayment(db, paymentId, { action: 'resolve_dispute_won' });
  assert.is(won.payment.status, 'dispute_won');
  assert.is(getAccountByCode(db, STANDARD_ACCOUNT_CODES.CHARGEBACK_ESCROW_RESERVE, 'USD').postedBalance, 0);
  assert.is(getAccountByCode(db, STANDARD_ACCOUNT_CODES.DISPUTE_FEE_REVENUE, 'USD').postedBalance, 0);

  const report = runReconciliation(db);
  assert.is(report.isBalanced, true);
  assert.is(report.accountMismatches.length, 0);
  assert.is(report.hashChain.valid, true);
  db.close();
});

paymentsSuite('writes off chargeback reserve cleanly on dispute_lost', async () => {
  const db = await createLedgerDatabase();
  const { payment } = await createPayment(db, {
    merchantId: 'merch_pacific',
    merchantName: 'Pacific Timber Supply',
    currency: 'USD',
    amount: 20000,
    feeBps: 300,
  });

  await transitionPayment(db, payment.id, { action: 'authorize' });
  await transitionPayment(db, payment.id, { action: 'capture' });
  await transitionPayment(db, payment.id, { action: 'settle' });
  await transitionPayment(db, payment.id, { action: 'dispute', disputeFee: 1500 });
  const lost = await transitionPayment(db, payment.id, { action: 'resolve_dispute_lost' });

  assert.is(lost.payment.status, 'dispute_lost');
  assert.is(getAccountByCode(db, STANDARD_ACCOUNT_CODES.CHARGEBACK_ESCROW_RESERVE, 'USD').postedBalance, 0);
  assert.is(getAccountByCode(db, STANDARD_ACCOUNT_CODES.CHARGEBACK_WRITEOFF_EXPENSE, 'USD').postedBalance, 21500);
  assert.is(getAccountByCode(db, STANDARD_ACCOUNT_CODES.DISPUTE_FEE_REVENUE, 'USD').postedBalance, 1500);

  assert.is(runReconciliation(db).isBalanced, true);
  db.close();
});

paymentsSuite('rejects invalid payment state transitions and boundary violations', async () => {
  const db = await createLedgerDatabase();
  const { payment } = await createPayment(db, {
    merchantId: 'merch_alder',
    merchantName: 'Alder Marine Supply',
    currency: 'USD',
    amount: 12000,
  });

  await transitionPayment(db, payment.id, { action: 'authorize' });

  let refundUncapturedRejected = false;
  try {
    await transitionPayment(db, payment.id, { action: 'refund', amount: 1000 });
  } catch (err) {
    refundUncapturedRejected = err instanceof InvalidPaymentTransitionError;
  }
  assert.is(refundUncapturedRejected, true);

  let overCaptureRejected = false;
  try {
    await transitionPayment(db, payment.id, { action: 'capture', amount: 15000 });
  } catch (err) {
    overCaptureRejected = err instanceof InvalidPaymentTransitionError;
  }
  assert.is(overCaptureRejected, true);

  await transitionPayment(db, payment.id, { action: 'capture', amount: 10000, finalCapture: true });

  let secondCaptureAfterFinalRejected = false;
  try {
    await transitionPayment(db, payment.id, { action: 'capture', amount: 1000 });
  } catch (err) {
    secondCaptureAfterFinalRejected = err instanceof InvalidPaymentTransitionError;
  }
  assert.is(secondCaptureAfterFinalRejected, true);

  await transitionPayment(db, payment.id, { action: 'settle' });

  let doubleSettleRejected = false;
  try {
    await transitionPayment(db, payment.id, { action: 'settle' });
  } catch (err) {
    doubleSettleRejected = err instanceof InvalidPaymentTransitionError;
  }
  assert.is(doubleSettleRejected, true);

  let overRefundRejected = false;
  try {
    await transitionPayment(db, payment.id, { action: 'refund', amount: 11000 });
  } catch (err) {
    overRefundRejected = err instanceof InvalidPaymentTransitionError;
  }
  assert.is(overRefundRejected, true);

  db.close();
});

paymentsSuite('maintains trial balance and hash-chain integrity across 50+ mixed operations', async () => {
  const db = await createLedgerDatabase();
  const currencies = ['USD', 'EUR', 'GBP'];
  let operationCount = 0;

  for (let i = 0; i < 12; i += 1) {
    const currency = currencies[i % currencies.length];
    const amount = 5000 + i * 750;
    const { payment } = await createPayment(db, {
      merchantId: `merch_${i % 4}`,
      merchantName: `Merchant Group ${i % 4}`,
      currency,
      amount,
      feeBps: 200 + (i % 3) * 50,
    });
    operationCount += 1;

    await transitionPayment(db, payment.id, { action: 'authorize' });
    operationCount += 1;

    if (i % 4 === 0) {
      await transitionPayment(db, payment.id, {
        action: 'capture',
        amount: Math.floor(amount / 2),
        finalCapture: false,
      });
      await transitionPayment(db, payment.id, {
        action: 'capture',
        amount: Math.floor(amount / 4),
        finalCapture: true,
      });
      operationCount += 2;
    } else {
      await transitionPayment(db, payment.id, { action: 'capture' });
      operationCount += 1;
    }

    if (i % 3 !== 2) {
      await transitionPayment(db, payment.id, { action: 'settle' });
      operationCount += 1;
    }

    if (i % 2 === 0) {
      await transitionPayment(db, payment.id, {
        action: 'refund',
        amount: 1000,
        feePolicy: 'proportional',
      });
      operationCount += 1;
    }

    if (i % 5 === 1) {
      await transitionPayment(db, payment.id, {
        action: 'dispute',
        disputeFee: 1500,
      });
      await transitionPayment(db, payment.id, {
        action: i % 2 === 0 ? 'resolve_dispute_won' : 'resolve_dispute_lost',
      });
      operationCount += 2;
    }
  }

  assert.ok(operationCount >= 50);
  const report = runReconciliation(db);
  assert.is(report.isBalanced, true);
  assert.is(report.totalDebits, report.totalCredits);
  assert.is(report.totalPendingDebits, report.totalPendingCredits);
  assert.is(report.accountMismatches.length, 0);
  assert.is(report.hashChain.valid, true);
  assert.is(report.hashChain.checkedCount, report.entryCount);
  db.close();
});

paymentsSuite('conserves platform fee pennies across consecutive partial refunds', async () => {
  const db = await createLedgerDatabase();
  const { payment } = await createPayment(db, {
    merchantId: 'merch_olympic',
    merchantName: 'Olympic Grain Co',
    currency: 'USD',
    amount: 10001,
    feeBps: 275,
  });

  await transitionPayment(db, payment.id, { action: 'authorize' });
  const cap = await transitionPayment(db, payment.id, { action: 'capture' });
  const totalFee = cap.payment.platformFeeAmount;

  await transitionPayment(db, payment.id, {
    action: 'refund',
    amount: 3333,
    feePolicy: 'proportional',
  });
  await transitionPayment(db, payment.id, {
    action: 'refund',
    amount: 3334,
    feePolicy: 'proportional',
  });
  const finalRefund = await transitionPayment(db, payment.id, {
    action: 'refund',
    amount: 3334,
    feePolicy: 'proportional',
  });

  assert.is(finalRefund.payment.refundedAmount, 10001);
  assert.is(finalRefund.payment.refundedFeeAmount, totalFee);
  assert.is(getAccountByCode(db, STANDARD_ACCOUNT_CODES.PLATFORM_FEE_REVENUE, 'USD').postedBalance, 0);
  assert.is(runReconciliation(db).isBalanced, true);
  db.close();
});

paymentsSuite('blocks dispute resolution outside disputed state and capture after settle', async () => {
  const db = await createLedgerDatabase();
  const { payment } = await createPayment(db, {
    merchantId: 'merch_sound',
    merchantName: 'Sound Marine Instruments',
    currency: 'USD',
    amount: 15000,
  });

  await transitionPayment(db, payment.id, { action: 'authorize' });
  await transitionPayment(db, payment.id, { action: 'capture', amount: 10000, finalCapture: false });
  await transitionPayment(db, payment.id, { action: 'settle' });

  let captureAfterSettleRejected = false;
  try {
    await transitionPayment(db, payment.id, { action: 'capture', amount: 2000 });
  } catch (err) {
    captureAfterSettleRejected = err instanceof InvalidPaymentTransitionError;
  }
  assert.is(captureAfterSettleRejected, true);

  let resolveWithoutDisputeRejected = false;
  try {
    await transitionPayment(db, payment.id, { action: 'resolve_dispute_won' });
  } catch (err) {
    resolveWithoutDisputeRejected = err instanceof InvalidPaymentTransitionError;
  }
  assert.is(resolveWithoutDisputeRejected, true);
  db.close();
});
