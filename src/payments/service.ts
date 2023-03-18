import crypto from 'crypto';
import { RawLedgerDatabase } from '../db/client';
import { assertSafeMinorAmount, assertValidCurrency, ensureChartOfAccounts } from '../ledger/accounts';
import { LedgerError, PaymentRecord } from '../ledger/types';

export interface CreatePaymentInput {
  id?: string;
  merchantId: string;
  merchantName: string;
  currency: string;
  amount: number;
  feeBps?: number;
}

export function rowToPayment(r: Record<string, unknown>): PaymentRecord {
  return {
    id: String(r.id),
    merchantId: String(r.merchant_id),
    merchantName: String(r.merchant_name),
    currency: String(r.currency),
    amount: Number(r.amount),
    authorizedAmount: Number(r.authorized_amount),
    holdRemaining: Number(r.hold_remaining),
    capturedAmount: Number(r.captured_amount),
    settledAmount: Number(r.settled_amount),
    refundedAmount: Number(r.refunded_amount),
    refundedFeeAmount: Number(r.refunded_fee_amount),
    feeBps: Number(r.fee_bps),
    platformFeeAmount: Number(r.platform_fee_amount),
    disputedAmount: Number(r.disputed_amount),
    disputeFeeAmount: Number(r.dispute_fee_amount),
    status: r.status as PaymentRecord['status'],
    version: Number(r.version),
    createdAt: String(r.created_at),
    updatedAt: String(r.updated_at),
  };
}

export function getPayment(db: RawLedgerDatabase, paymentId: string): PaymentRecord {
  const stmt = db.raw.prepare('SELECT * FROM payments WHERE id = ?');
  stmt.bind([paymentId]);
  if (!stmt.step()) {
    stmt.free();
    throw new LedgerError(`Payment not found: ${paymentId}`, 'PAYMENT_NOT_FOUND', 404);
  }
  const payment = rowToPayment(stmt.getAsObject());
  stmt.free();
  return payment;
}

export async function createPayment(db: RawLedgerDatabase, input: CreatePaymentInput): Promise<{ payment: PaymentRecord }> {
  const currency = assertValidCurrency(input.currency);
  assertSafeMinorAmount(input.amount, 'payment.amount');
  ensureChartOfAccounts(db, currency);
  const now = new Date().toISOString();
  const payment: PaymentRecord = {
    id: input.id ?? `pay_${crypto.randomUUID().slice(0, 12)}`,
    merchantId: input.merchantId,
    merchantName: input.merchantName,
    currency,
    amount: input.amount,
    authorizedAmount: 0,
    holdRemaining: 0,
    capturedAmount: 0,
    settledAmount: 0,
    refundedAmount: 0,
    refundedFeeAmount: 0,
    feeBps: input.feeBps ?? 250,
    platformFeeAmount: 0,
    disputedAmount: 0,
    disputeFeeAmount: 0,
    status: 'created',
    version: 1,
    createdAt: now,
    updatedAt: now,
  };
  db.raw.run(
    'INSERT INTO payments (id, merchant_id, merchant_name, currency, amount, fee_bps, status, version, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?, ?)',
    [payment.id, payment.merchantId, payment.merchantName, currency, payment.amount, payment.feeBps, 'created', now, now]
  );
  return { payment };
}
