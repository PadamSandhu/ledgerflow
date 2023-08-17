import { LedgerDatabase } from './client';
import { payments } from './schema';
import { ensureChartOfAccounts } from '../ledger/accounts';
import { createPayment, transitionPayment } from '../payments/service';

export async function ensureSeededLedger(ledgerDb: LedgerDatabase): Promise<boolean> {
  const existing = ledgerDb.db.select().from(payments).limit(1).all();
  if (existing.length > 0) {
    return false;
  }

  ensureChartOfAccounts(ledgerDb, 'USD');
  ensureChartOfAccounts(ledgerDb, 'EUR');

  const p1 = await createPayment(
    ledgerDb,
    {
      id: 'pay_northstar_001',
      merchantId: 'merch_northstar_coffee',
      merchantName: 'Northstar Coffee Roasters',
      currency: 'USD',
      amount: 14850,
      feeBps: 250,
    },
    'seed-northstar-create-001'
  );
  await transitionPayment(ledgerDb, p1.payment.id, { action: 'authorize' }, 'seed-northstar-auth-001');
  await transitionPayment(ledgerDb, p1.payment.id, { action: 'capture' }, 'seed-northstar-cap-001');
  await transitionPayment(ledgerDb, p1.payment.id, { action: 'settle' }, 'seed-northstar-settle-001');

  const p2 = await createPayment(
    ledgerDb,
    {
      id: 'pay_cascade_002',
      merchantId: 'merch_cascade_freight',
      merchantName: 'Cascade Freight Logistics',
      currency: 'USD',
      amount: 82000,
      feeBps: 220,
    },
    'seed-cascade-create-002'
  );
  await transitionPayment(ledgerDb, p2.payment.id, { action: 'authorize' }, 'seed-cascade-auth-002');
  await transitionPayment(
    ledgerDb,
    p2.payment.id,
    { action: 'capture', amount: 64000, finalCapture: true },
    'seed-cascade-cap-002'
  );
  await transitionPayment(ledgerDb, p2.payment.id, { action: 'settle' }, 'seed-cascade-settle-002');
  await transitionPayment(
    ledgerDb,
    p2.payment.id,
    { action: 'refund', amount: 16000, feePolicy: 'proportional' },
    'seed-cascade-refund-002'
  );

  const p3 = await createPayment(
    ledgerDb,
    {
      id: 'pay_harborview_003',
      merchantId: 'merch_harborview_clinic',
      merchantName: 'Harborview Medical Clinic',
      currency: 'USD',
      amount: 35000,
      feeBps: 290,
    },
    'seed-harborview-create-003'
  );
  await transitionPayment(ledgerDb, p3.payment.id, { action: 'authorize' }, 'seed-harborview-auth-003');
  await transitionPayment(ledgerDb, p3.payment.id, { action: 'capture' }, 'seed-harborview-cap-003');
  await transitionPayment(ledgerDb, p3.payment.id, { action: 'settle' }, 'seed-harborview-settle-003');
  await transitionPayment(
    ledgerDb,
    p3.payment.id,
    { action: 'dispute', amount: 35000, disputeFee: 1500 },
    'seed-harborview-dispute-003'
  );

  const p4 = await createPayment(
    ledgerDb,
    {
      id: 'pay_summit_004',
      merchantId: 'merch_summit_cloud',
      merchantName: 'Summit Cloud Computing',
      currency: 'EUR',
      amount: 49900,
      feeBps: 240,
    },
    'seed-summit-create-004'
  );
  await transitionPayment(ledgerDb, p4.payment.id, { action: 'authorize' }, 'seed-summit-auth-004');

  return true;
}
