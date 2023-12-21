import crypto from 'crypto';
import { and, desc, eq } from 'drizzle-orm';
import { LedgerDatabase } from '../db/client';
import { payments } from '../db/schema';
import {
  assertSafeMinorAmount,
  assertValidCurrency,
  ensureChartOfAccounts,
  STANDARD_ACCOUNT_CODES,
} from '../ledger/accounts';
import { getJournalEntriesByReference, postJournalEntry } from '../ledger/engine';
import { executeIdempotent } from '../ledger/idempotency';
import {
  FeeRefundPolicy,
  JournalEntryWithLines,
  JournalLineInput,
  LedgerError,
  PaymentAction,
  PaymentRecord,
  VersionConflictError,
} from '../ledger/types';
import { planPaymentTransition, TransitionPlan } from './state-machine';

export interface CreatePaymentInput {
  id?: string;
  merchantId: string;
  merchantName: string;
  currency: string;
  amount: number;
  feeBps?: number;
}

export interface TransitionPaymentInput {
  action: PaymentAction;
  amount?: number;
  finalCapture?: boolean;
  feePolicy?: FeeRefundPolicy;
  disputeFee?: number;
}

export interface PaymentMutationResult {
  payment: PaymentRecord;
  journalEntries: JournalEntryWithLines[];
  replayed: boolean;
}

export function getPayment(ledgerDb: LedgerDatabase, paymentId: string): PaymentRecord {
  const row = ledgerDb.db.select().from(payments).where(eq(payments.id, paymentId)).all()[0];
  if (!row) {
    throw new LedgerError(`Payment not found: ${paymentId}`, 'PAYMENT_NOT_FOUND', 404);
  }
  return row;
}

export function listPayments(ledgerDb: LedgerDatabase): PaymentRecord[] {
  return ledgerDb.db.select().from(payments).orderBy(desc(payments.createdAt)).all();
}

export function getPaymentJournalEntries(ledgerDb: LedgerDatabase, paymentId: string): JournalEntryWithLines[] {
  return getJournalEntriesByReference(ledgerDb, paymentId);
}

async function maybeIdempotent<T>(
  ledgerDb: LedgerDatabase,
  idempotencyKey: string | undefined,
  operation: string,
  payload: unknown,
  successStatus: number,
  fn: () => T
): Promise<{ result: T; replayed: boolean }> {
  if (!idempotencyKey) {
    return { result: fn(), replayed: false };
  }
  const executed = await executeIdempotent(
    ledgerDb,
    { key: idempotencyKey, operation, payload, successStatus },
    fn
  );
  return { result: executed.body, replayed: executed.replayed };
}

export async function createPayment(
  ledgerDb: LedgerDatabase,
  input: CreatePaymentInput,
  idempotencyKey?: string
): Promise<PaymentMutationResult> {
  const currency = assertValidCurrency(input.currency);
  assertSafeMinorAmount(input.amount, 'payment.amount');
  const feeBps = input.feeBps ?? 250;
  if (!Number.isSafeInteger(feeBps) || feeBps < 0 || feeBps > 5000) {
    throw new LedgerError('feeBps must be an integer between 0 and 5000', 'INVALID_FEE_BPS', 400);
  }
  if (!input.merchantId.trim() || !input.merchantName.trim()) {
    throw new LedgerError('merchantId and merchantName are required', 'INVALID_MERCHANT', 400);
  }

  const { result, replayed } = await maybeIdempotent(
    ledgerDb,
    idempotencyKey,
    'payment:create',
    {
      merchantId: input.merchantId,
      merchantName: input.merchantName,
      currency,
      amount: input.amount,
      feeBps,
    },
    201,
    () => {
      ensureChartOfAccounts(ledgerDb, currency);
      const now = new Date().toISOString();
      const record: PaymentRecord = {
        id: input.id ?? `pay_${crypto.randomUUID().slice(0, 12)}`,
        merchantId: input.merchantId.trim(),
        merchantName: input.merchantName.trim(),
        currency,
        amount: input.amount,
        authorizedAmount: 0,
        holdRemaining: 0,
        capturedAmount: 0,
        settledAmount: 0,
        refundedAmount: 0,
        refundedFeeAmount: 0,
        feeBps,
        platformFeeAmount: 0,
        disputedAmount: 0,
        disputeFeeAmount: 0,
        status: 'created',
        version: 1,
        createdAt: now,
        updatedAt: now,
      };
      ledgerDb.transaction((tx) => {
        tx.insert(payments).values(record).run();
      });
      return record;
    }
  );

  return {
    payment: result,
    journalEntries: getPaymentJournalEntries(ledgerDb, result.id),
    replayed,
  };
}

function postTransitionEntries(
  ledgerDb: LedgerDatabase,
  payment: PaymentRecord,
  plan: TransitionPlan,
  action: PaymentAction,
  now: string
): JournalEntryWithLines[] {
  const coa = ensureChartOfAccounts(ledgerDb, payment.currency);
  const postedEntries: JournalEntryWithLines[] = [];

  if (action === 'authorize') {
    postedEntries.push(
      postJournalEntry(ledgerDb, {
        reference: payment.id,
        description: `Authorization hold for ${payment.merchantName}`,
        currency: payment.currency,
        entryKind: 'pending',
        postedAt: now,
        lines: [
          { accountId: coa[STANDARD_ACCOUNT_CODES.AUTH_HOLD_RECEIVABLE].id, side: 'debit', amount: plan.actionAmount },
          { accountId: coa[STANDARD_ACCOUNT_CODES.PENDING_AUTH_HOLD].id, side: 'credit', amount: plan.actionAmount },
        ],
      })
    );
    return postedEntries;
  }

  if (action === 'capture') {
    if (plan.releaseHoldAmount > 0) {
      postedEntries.push(
        postJournalEntry(ledgerDb, {
          reference: payment.id,
          description: `Release authorization hold on capture (${payment.id})`,
          currency: payment.currency,
          entryKind: 'pending',
          postedAt: now,
          lines: [
            { accountId: coa[STANDARD_ACCOUNT_CODES.PENDING_AUTH_HOLD].id, side: 'debit', amount: plan.releaseHoldAmount },
            { accountId: coa[STANDARD_ACCOUNT_CODES.AUTH_HOLD_RECEIVABLE].id, side: 'credit', amount: plan.releaseHoldAmount },
          ],
        })
      );
    }

    const lines: JournalLineInput[] = [
      { accountId: coa[STANDARD_ACCOUNT_CODES.CARD_NETWORK_CLEARING].id, side: 'debit', amount: plan.actionAmount },
      { accountId: coa[STANDARD_ACCOUNT_CODES.MERCHANT_PAYABLE].id, side: 'credit', amount: plan.netMerchantDelta },
    ];
    if (plan.platformFeeDelta > 0) {
      lines.push({
        accountId: coa[STANDARD_ACCOUNT_CODES.PLATFORM_FEE_REVENUE].id,
        side: 'credit',
        amount: plan.platformFeeDelta,
      });
    }

    postedEntries.push(
      postJournalEntry(ledgerDb, {
        reference: payment.id,
        description: `Capture payment for ${payment.merchantName}`,
        currency: payment.currency,
        entryKind: 'posted',
        postedAt: now,
        lines,
      })
    );
    return postedEntries;
  }

  if (action === 'settle') {
    if (plan.releaseHoldAmount > 0) {
      postedEntries.push(
        postJournalEntry(ledgerDb, {
          reference: payment.id,
          description: `Release remaining authorization hold on settlement (${payment.id})`,
          currency: payment.currency,
          entryKind: 'pending',
          postedAt: now,
          lines: [
            { accountId: coa[STANDARD_ACCOUNT_CODES.PENDING_AUTH_HOLD].id, side: 'debit', amount: plan.releaseHoldAmount },
            { accountId: coa[STANDARD_ACCOUNT_CODES.AUTH_HOLD_RECEIVABLE].id, side: 'credit', amount: plan.releaseHoldAmount },
          ],
        })
      );
    }

    postedEntries.push(
      postJournalEntry(ledgerDb, {
        reference: payment.id,
        description: `Settle merchant payable to bank clearing (${payment.merchantName})`,
        currency: payment.currency,
        entryKind: 'posted',
        postedAt: now,
        lines: [
          { accountId: coa[STANDARD_ACCOUNT_CODES.MERCHANT_PAYABLE].id, side: 'debit', amount: plan.actionAmount },
          { accountId: coa[STANDARD_ACCOUNT_CODES.SETTLEMENT_BANK_CLEARING].id, side: 'credit', amount: plan.actionAmount },
        ],
      })
    );
    return postedEntries;
  }

  if (action === 'refund') {
    const sourceLiabilityCode =
      payment.settledAmount > 0
        ? STANDARD_ACCOUNT_CODES.SETTLEMENT_BANK_CLEARING
        : STANDARD_ACCOUNT_CODES.MERCHANT_PAYABLE;

    const feeReversal = Math.abs(plan.platformFeeDelta);
    const merchantReversal = Math.abs(plan.netMerchantDelta);
    const lines: JournalLineInput[] = [
      { accountId: coa[sourceLiabilityCode].id, side: 'debit', amount: merchantReversal },
    ];
    if (feeReversal > 0) {
      lines.push({
        accountId: coa[STANDARD_ACCOUNT_CODES.PLATFORM_FEE_REVENUE].id,
        side: 'debit',
        amount: feeReversal,
      });
    }
    lines.push({
      accountId: coa[STANDARD_ACCOUNT_CODES.CARD_NETWORK_CLEARING].id,
      side: 'credit',
      amount: plan.actionAmount,
    });

    postedEntries.push(
      postJournalEntry(ledgerDb, {
        reference: payment.id,
        description: `Refund payment to cardholder (${payment.merchantName})`,
        currency: payment.currency,
        entryKind: 'posted',
        postedAt: now,
        lines,
      })
    );
    return postedEntries;
  }

  if (action === 'dispute') {
    const reserveTotal = plan.actionAmount + plan.disputeFeeAmount;
    const lines: JournalLineInput[] = [
      { accountId: coa[STANDARD_ACCOUNT_CODES.CHARGEBACK_ESCROW_RESERVE].id, side: 'debit', amount: reserveTotal },
      { accountId: coa[STANDARD_ACCOUNT_CODES.CARD_NETWORK_CLEARING].id, side: 'credit', amount: plan.actionAmount },
    ];
    if (plan.disputeFeeAmount > 0) {
      lines.push({
        accountId: coa[STANDARD_ACCOUNT_CODES.DISPUTE_FEE_REVENUE].id,
        side: 'credit',
        amount: plan.disputeFeeAmount,
      });
    }

    postedEntries.push(
      postJournalEntry(ledgerDb, {
        reference: payment.id,
        description: `Chargeback escrow reserve (${payment.merchantName})`,
        currency: payment.currency,
        entryKind: 'posted',
        postedAt: now,
        lines,
      })
    );
    return postedEntries;
  }

  if (action === 'resolve_dispute_won') {
    const reserveTotal = plan.actionAmount + plan.disputeFeeAmount;
    const lines: JournalLineInput[] = [
      { accountId: coa[STANDARD_ACCOUNT_CODES.CARD_NETWORK_CLEARING].id, side: 'debit', amount: plan.actionAmount },
    ];
    if (plan.disputeFeeAmount > 0) {
      lines.push({
        accountId: coa[STANDARD_ACCOUNT_CODES.DISPUTE_FEE_REVENUE].id,
        side: 'debit',
        amount: plan.disputeFeeAmount,
      });
    }
    lines.push({
      accountId: coa[STANDARD_ACCOUNT_CODES.CHARGEBACK_ESCROW_RESERVE].id,
      side: 'credit',
      amount: reserveTotal,
    });

    postedEntries.push(
      postJournalEntry(ledgerDb, {
        reference: payment.id,
        description: `Dispute won, release chargeback escrow (${payment.merchantName})`,
        currency: payment.currency,
        entryKind: 'posted',
        postedAt: now,
        lines,
      })
    );
    return postedEntries;
  }

  const writeOffTotal = plan.actionAmount + plan.disputeFeeAmount;
  postedEntries.push(
    postJournalEntry(ledgerDb, {
      reference: payment.id,
      description: `Dispute lost, write off chargeback escrow (${payment.merchantName})`,
      currency: payment.currency,
      entryKind: 'posted',
      postedAt: now,
      lines: [
        { accountId: coa[STANDARD_ACCOUNT_CODES.CHARGEBACK_WRITEOFF_EXPENSE].id, side: 'debit', amount: writeOffTotal },
        { accountId: coa[STANDARD_ACCOUNT_CODES.CHARGEBACK_ESCROW_RESERVE].id, side: 'credit', amount: writeOffTotal },
      ],
    })
  );
  return postedEntries;
}

export async function transitionPayment(
  ledgerDb: LedgerDatabase,
  paymentId: string,
  input: TransitionPaymentInput,
  idempotencyKey?: string
): Promise<PaymentMutationResult> {
  const { result, replayed } = await maybeIdempotent(
    ledgerDb,
    idempotencyKey,
    `payment:${input.action}:${paymentId}`,
    {
      paymentId,
      action: input.action,
      amount: input.amount ?? null,
      finalCapture: input.finalCapture ?? null,
      feePolicy: input.feePolicy ?? null,
      disputeFee: input.disputeFee ?? null,
    },
    200,
    () => {
      return ledgerDb.transaction((tx) => {
        const current = tx.select().from(payments).where(eq(payments.id, paymentId)).all()[0];
        if (!current) {
          throw new LedgerError(`Payment not found: ${paymentId}`, 'PAYMENT_NOT_FOUND', 404);
        }

        const plan = planPaymentTransition(current, input);
        const now = new Date().toISOString();

        const createdEntries = postTransitionEntries(ledgerDb, current, plan, input.action, now);

        const updatedRows = tx
          .update(payments)
          .set({
            ...plan.updates,
            version: current.version + 1,
            updatedAt: now,
          })
          .where(and(eq(payments.id, paymentId), eq(payments.version, current.version)))
          .returning()
          .all();

        if (updatedRows.length === 0) {
          throw new VersionConflictError(`Concurrent update detected on payment ${paymentId}`);
        }

        return {
          payment: updatedRows[0],
          entries: createdEntries,
        };
      });
    }
  );

  return {
    payment: result.payment,
    journalEntries: getPaymentJournalEntries(ledgerDb, result.payment.id),
    replayed,
  };
}
