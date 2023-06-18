import { RawLedgerDatabase } from './client';
import { ensureChartOfAccounts } from '../ledger/accounts';
import { createPayment, transitionPayment } from '../payments/service';

export async function seedSamplePayments(db: RawLedgerDatabase): Promise<void> {
  ensureChartOfAccounts(db, 'USD');
  const { payment } = await createPayment(db, {
    id: 'pay_northstar_001',
    merchantId: 'merch_northstar_coffee',
    merchantName: 'Northstar Coffee Roasters',
    currency: 'USD',
    amount: 14850,
    feeBps: 250,
  });
  await transitionPayment(db, payment.id, { action: 'authorize' });
  await transitionPayment(db, payment.id, { action: 'capture' });
  await transitionPayment(db, payment.id, { action: 'settle' });
}
