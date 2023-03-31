import crypto from 'crypto';
import { RawLedgerDatabase } from '../db/client';
import { assertSafeMinorAmount, assertValidCurrency, ensureChartOfAccounts, STANDARD_ACCOUNT_CODES } from '../ledger/accounts';
import { postJournalEntry } from '../ledger/engine';
import { planPaymentTransition } from './state-machine';
import { LedgerError, PaymentAction, PaymentRecord } from '../ledger/types';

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

export async function transitionPayment(
  db: RawLedgerDatabase,
  paymentId: string,
  input: { action: PaymentAction; amount?: number; finalCapture?: boolean }
): Promise<{ payment: PaymentRecord }> {
  const current = getPayment(db, paymentId);
  const plan = planPaymentTransition(current, input);
  const coa = ensureChartOfAccounts(db, current.currency);
  const now = new Date().toISOString();

  if (input.action === 'authorize') {
    postJournalEntry(db, {
      reference: current.id,
      description: `Authorization hold for ${current.merchantName}`,
      currency: current.currency,
      entryKind: 'pending',
      postedAt: now,
      lines: [
        { accountId: coa[STANDARD_ACCOUNT_CODES.AUTH_HOLD_RECEIVABLE].id, side: 'debit', amount: plan.actionAmount },
        { accountId: coa[STANDARD_ACCOUNT_CODES.PENDING_AUTH_HOLD].id, side: 'credit', amount: plan.actionAmount },
      ],
    });
  } else if (input.action === 'capture') {
    if (plan.releaseHoldAmount > 0) {
      postJournalEntry(db, {
        reference: current.id,
        description: `Release hold on capture (${current.id})`,
        currency: current.currency,
        entryKind: 'pending',
        postedAt: now,
        lines: [
          { accountId: coa[STANDARD_ACCOUNT_CODES.PENDING_AUTH_HOLD].id, side: 'debit', amount: plan.releaseHoldAmount },
          { accountId: coa[STANDARD_ACCOUNT_CODES.AUTH_HOLD_RECEIVABLE].id, side: 'credit', amount: plan.releaseHoldAmount },
        ],
      });
    }
    postJournalEntry(db, {
      reference: current.id,
      description: `Capture payment for ${current.merchantName}`,
      currency: current.currency,
      entryKind: 'posted',
      postedAt: now,
      lines: [
        { accountId: coa[STANDARD_ACCOUNT_CODES.CARD_NETWORK_CLEARING].id, side: 'debit', amount: plan.actionAmount },
        { accountId: coa[STANDARD_ACCOUNT_CODES.MERCHANT_PAYABLE].id, side: 'credit', amount: plan.netMerchantDelta },
        ...(plan.platformFeeDelta > 0
          ? [{ accountId: coa[STANDARD_ACCOUNT_CODES.PLATFORM_FEE_REVENUE].id, side: 'credit' as const, amount: plan.platformFeeDelta }]
          : []),
      ],
    });
  } else if (input.action === 'settle') {
    postJournalEntry(db, {
      reference: current.id,
      description: `Settle merchant payable (${current.merchantName})`,
      currency: current.currency,
      entryKind: 'posted',
      postedAt: now,
      lines: [
        { accountId: coa[STANDARD_ACCOUNT_CODES.MERCHANT_PAYABLE].id, side: 'debit', amount: plan.actionAmount },
        { accountId: coa[STANDARD_ACCOUNT_CODES.SETTLEMENT_BANK_CLEARING].id, side: 'credit', amount: plan.actionAmount },
      ],
    });
  } else if (input.action === 'refund') {
    const liabilityCode =
      current.settledAmount > 0 ? STANDARD_ACCOUNT_CODES.SETTLEMENT_BANK_CLEARING : STANDARD_ACCOUNT_CODES.MERCHANT_PAYABLE;
    const feeRev = Math.abs(plan.platformFeeDelta);
    postJournalEntry(db, {
      reference: current.id,
      description: `Refund payment (${current.merchantName})`,
      currency: current.currency,
      entryKind: 'posted',
      postedAt: now,
      lines: [
        { accountId: coa[liabilityCode].id, side: 'debit', amount: Math.abs(plan.netMerchantDelta) },
        ...(feeRev > 0 ? [{ accountId: coa[STANDARD_ACCOUNT_CODES.PLATFORM_FEE_REVENUE].id, side: 'debit' as const, amount: feeRev }] : []),
        { accountId: coa[STANDARD_ACCOUNT_CODES.CARD_NETWORK_CLEARING].id, side: 'credit', amount: plan.actionAmount },
      ],
    });

  } else if (input.action === 'dispute') {
    postJournalEntry(db, {
      reference: current.id,
      description: `Chargeback reserve (${current.merchantName})`,
      currency: current.currency,
      entryKind: 'posted',
      postedAt: now,
      lines: [
        { accountId: coa[STANDARD_ACCOUNT_CODES.CHARGEBACK_ESCROW_RESERVE].id, side: 'debit', amount: plan.actionAmount + plan.disputeFeeAmount },
        { accountId: coa[STANDARD_ACCOUNT_CODES.CARD_NETWORK_CLEARING].id, side: 'credit', amount: plan.actionAmount },
        ...(plan.disputeFeeAmount > 0 ? [{ accountId: coa[STANDARD_ACCOUNT_CODES.DISPUTE_FEE_REVENUE].id, side: 'credit' as const, amount: plan.disputeFeeAmount }] : []),
      ],
    });
  } else if (input.action === 'resolve_dispute_won') {
    postJournalEntry(db, {
      reference: current.id,
      description: `Dispute won (${current.merchantName})`,
      currency: current.currency,
      entryKind: 'posted',
      postedAt: now,
      lines: [
        { accountId: coa[STANDARD_ACCOUNT_CODES.CARD_NETWORK_CLEARING].id, side: 'debit', amount: plan.actionAmount },
        ...(plan.disputeFeeAmount > 0 ? [{ accountId: coa[STANDARD_ACCOUNT_CODES.DISPUTE_FEE_REVENUE].id, side: 'debit' as const, amount: plan.disputeFeeAmount }] : []),
        { accountId: coa[STANDARD_ACCOUNT_CODES.CHARGEBACK_ESCROW_RESERVE].id, side: 'credit', amount: plan.actionAmount + plan.disputeFeeAmount },
      ],
    });
  } else if (input.action === 'resolve_dispute_lost') {
    postJournalEntry(db, {
      reference: current.id,
      description: `Dispute lost write-off (${current.merchantName})`,
      currency: current.currency,
      entryKind: 'posted',
      postedAt: now,
      lines: [
        { accountId: coa[STANDARD_ACCOUNT_CODES.CHARGEBACK_WRITEOFF_EXPENSE].id, side: 'debit', amount: plan.actionAmount + plan.disputeFeeAmount },
        { accountId: coa[STANDARD_ACCOUNT_CODES.CHARGEBACK_ESCROW_RESERVE].id, side: 'credit', amount: plan.actionAmount + plan.disputeFeeAmount },
      ],
    });
  }

  const next = { ...current, ...plan.updates, version: current.version + 1, updatedAt: now };
  db.raw.run(
    'UPDATE payments SET status = ?, authorized_amount = ?, hold_remaining = ?, captured_amount = ?, settled_amount = ?, refunded_amount = ?, refunded_fee_amount = ?, platform_fee_amount = ?, disputed_amount = ?, dispute_fee_amount = ?, version = ?, updated_at = ? WHERE id = ?',
    [next.status, next.authorizedAmount, next.holdRemaining, next.capturedAmount, next.settledAmount, next.refundedAmount, next.refundedFeeAmount, next.platformFeeAmount, next.disputedAmount, next.disputeFeeAmount, next.version, now, paymentId]
  );
  return { payment: next };
}
