'use client';

import React, { useState } from 'react';
import {
  FeeRefundPolicy,
  JournalEntryWithLines,
  LedgerAccount,
  PaymentAction,
  PaymentRecord,
} from '../ledger/types';
import { formatMinorUnits, statusBadgeTone } from '../lib/format';
import { getAvailableActions } from '../payments/state-machine';
import { JournalEntryTable } from './JournalEntryTable';

export interface PaymentLifecyclePanelProps {
  initialPayment: PaymentRecord;
  initialEntries: JournalEntryWithLines[];
  accountsById?: Record<string, LedgerAccount>;
}

const ACTION_LABELS: Record<PaymentAction, string> = {
  authorize: 'Authorize Hold',
  capture: 'Capture Funds',
  settle: 'Settle to Bank',
  refund: 'Issue Refund',
  dispute: 'Open Dispute',
  resolve_dispute_won: 'Win Dispute',
  resolve_dispute_lost: 'Lose Dispute',
};

export function PaymentLifecyclePanel({
  initialPayment,
  initialEntries,
  accountsById = {},
}: PaymentLifecyclePanelProps) {
  const [payment, setPayment] = useState<PaymentRecord>(initialPayment);
  const [entries, setEntries] = useState<JournalEntryWithLines[]>(initialEntries);
  const [amountInput, setAmountInput] = useState<string>('');
  const [idempotencyKey, setIdempotencyKey] = useState<string>(`idem-${initialPayment.id}-1`);
  const [feePolicy, setFeePolicy] = useState<FeeRefundPolicy>('proportional');
  const [finalCapture, setFinalCapture] = useState<boolean>(true);
  const [busy, setBusy] = useState<boolean>(false);
  const [feedback, setFeedback] = useState<{
    tone: 'ok' | 'replay' | 'error';
    message: string;
  } | null>(null);

  const availableActions = getAvailableActions(payment);

  async function triggerTransition(action: PaymentAction) {
    setBusy(true);
    setFeedback(null);
    try {
      const parsedAmount = amountInput.trim() ? Number.parseInt(amountInput.trim(), 10) : undefined;
      const response = await fetch('/api/payments', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          ...(idempotencyKey.trim() ? { 'idempotency-key': idempotencyKey.trim() } : {}),
        },
        body: JSON.stringify({
          paymentId: payment.id,
          action,
          ...(parsedAmount !== undefined && !Number.isNaN(parsedAmount) ? { amount: parsedAmount } : {}),
          ...(action === 'capture' ? { finalCapture } : {}),
          ...(action === 'refund' ? { feePolicy } : {}),
        }),
      });

      const data = await response.json();
      if (!response.ok) {
        setFeedback({
          tone: 'error',
          message: `${response.status} ${data.code ?? 'ERROR'}: ${data.error ?? 'Transition rejected'}`,
        });
        return;
      }

      setPayment(data.payment);
      setEntries(data.journalEntries ?? []);
      setFeedback({
        tone: data.replayed ? 'replay' : 'ok',
        message: data.replayed
          ? `Idempotent replay (${response.status}) for key "${idempotencyKey}" — zero duplicate postings`
          : `Transition "${action}" committed (${response.status}) -> status: ${data.payment.status}`,
      });
    } catch (err) {
      setFeedback({
        tone: 'error',
        message: err instanceof Error ? err.message : 'Network error',
      });
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-6">
      <div className="rounded-lg border border-[#e5e2d9] bg-white p-5 shadow-sm">
        <div className="flex flex-wrap items-start justify-between gap-4 border-b border-[#e5e2d9] pb-4">
          <div>
            <div className="flex items-center gap-2.5">
              <h2 className="font-mono text-lg font-semibold text-slate-900">{payment.id}</h2>
              <span
                className={`rounded-full border px-2.5 py-0.5 text-xs font-semibold ${statusBadgeTone(
                  payment.status
                )}`}
              >
                {payment.status}
              </span>
            </div>
            <p className="mt-1 text-sm text-slate-600">
              {payment.merchantName} ({payment.merchantId})
            </p>
          </div>
          <div className="text-right font-mono">
            <div className="text-xl font-semibold tabular-nums text-slate-900">
              {formatMinorUnits(payment.amount, payment.currency)}
            </div>
            <div className="text-xs text-slate-500">
              Fee {payment.feeBps} bps | v{payment.version}
            </div>
          </div>
        </div>

        <dl className="mt-4 grid grid-cols-2 gap-4 text-xs sm:grid-cols-3 lg:grid-cols-6">
          <div>
            <dt className="text-slate-500">Authorized</dt>
            <dd className="mt-0.5 font-mono font-semibold tabular-nums text-slate-900">
              {formatMinorUnits(payment.authorizedAmount, payment.currency)}
            </dd>
          </div>
          <div>
            <dt className="text-slate-500">Hold Remaining</dt>
            <dd className="mt-0.5 font-mono font-semibold tabular-nums text-slate-900">
              {formatMinorUnits(payment.holdRemaining, payment.currency)}
            </dd>
          </div>
          <div>
            <dt className="text-slate-500">Captured</dt>
            <dd className="mt-0.5 font-mono font-semibold tabular-nums text-slate-900">
              {formatMinorUnits(payment.capturedAmount, payment.currency)}
            </dd>
          </div>
          <div>
            <dt className="text-slate-500">Platform Fee</dt>
            <dd className="mt-0.5 font-mono font-semibold tabular-nums text-slate-900">
              {formatMinorUnits(payment.platformFeeAmount, payment.currency)}
            </dd>
          </div>
          <div>
            <dt className="text-slate-500">Settled</dt>
            <dd className="mt-0.5 font-mono font-semibold tabular-nums text-slate-900">
              {formatMinorUnits(payment.settledAmount, payment.currency)}
            </dd>
          </div>
          <div>
            <dt className="text-slate-500">Refunded</dt>
            <dd className="mt-0.5 font-mono font-semibold tabular-nums text-slate-900">
              {formatMinorUnits(payment.refundedAmount, payment.currency)}
            </dd>
          </div>
        </dl>
      </div>

      <div className="rounded-lg border border-[#e5e2d9] bg-white p-5 shadow-sm">
        <h3 className="text-sm font-semibold text-[#15211c]">State-Machine &amp; Idempotency Simulator</h3>
        <p className="mt-0.5 text-xs text-slate-500">
          Reusing the same Idempotency-Key with identical inputs replays the cached result; mutating parameters returns HTTP 409.
        </p>

        <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <label className="block text-xs">
            <span className="font-medium text-slate-700">Idempotency-Key</span>
            <input
              type="text"
              value={idempotencyKey}
              onChange={(e) => setIdempotencyKey(e.target.value)}
              className="mt-1 w-full rounded border border-slate-300 px-2.5 py-1.5 font-mono text-xs text-slate-900 focus:border-slate-500 focus:outline-none"
            />
          </label>

          <label className="block text-xs">
            <span className="font-medium text-slate-700">Minor-Unit Amount (optional)</span>
            <input
              type="number"
              min={1}
              placeholder="Default full eligible amount"
              value={amountInput}
              onChange={(e) => setAmountInput(e.target.value)}
              className="mt-1 w-full rounded border border-slate-300 px-2.5 py-1.5 font-mono text-xs text-slate-900 focus:border-slate-500 focus:outline-none"
            />
          </label>

          <label className="block text-xs">
            <span className="font-medium text-slate-700">Refund Fee Policy</span>
            <select
              value={feePolicy}
              onChange={(e) => setFeePolicy(e.target.value as FeeRefundPolicy)}
              className="mt-1 w-full rounded border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-900 focus:border-slate-500 focus:outline-none"
            >
              <option value="proportional">Proportional fee reversal</option>
              <option value="retain_fee">Retain platform fee</option>
            </select>
          </label>

          <label className="flex items-center gap-2 pt-5 text-xs text-slate-700">
            <input
              type="checkbox"
              checked={finalCapture}
              onChange={(e) => setFinalCapture(e.target.checked)}
              className="h-4 w-4 rounded border-slate-300"
            />
            <span>Release remaining hold on capture</span>
          </label>
        </div>

        <div className="mt-4 flex flex-wrap gap-2">
          {(Object.keys(ACTION_LABELS) as PaymentAction[]).map((action) => {
            const isValid = availableActions.includes(action);
            return (
              <button
                key={action}
                type="button"
                disabled={busy}
                onClick={() => triggerTransition(action)}
                className={`rounded border px-3 py-1.5 text-xs font-medium transition ${
                  isValid
                    ? 'border-[#065f46] bg-[#065f46] text-white hover:bg-[#047857]'
                    : 'border-[#e5e2d9] bg-[#fafaf7] text-[#627068] hover:bg-[#f4f2ec]'
                }`}
              >
                {ACTION_LABELS[action]}
              </button>
            );
          })}
        </div>

        {feedback && (
          <div
            className={`mt-4 rounded border px-3 py-2 font-mono text-xs ${
              feedback.tone === 'error'
                ? 'border-rose-300 bg-rose-50 text-rose-800'
                : feedback.tone === 'replay'
                ? 'border-amber-300 bg-amber-50 text-amber-900'
                : 'border-emerald-300 bg-emerald-50 text-emerald-800'
            }`}
          >
            {feedback.message}
          </div>
        )}
      </div>

      <JournalEntryTable entries={entries} accountsById={accountsById} chainValid={true} />
    </div>
  );
}
