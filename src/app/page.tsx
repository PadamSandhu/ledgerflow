import React from 'react';
import Link from 'next/link';
import { getDefaultLedgerDatabase } from '../db/client';
import { ensureSeededLedger } from '../db/seed-data';
import { listAccounts } from '../ledger/accounts';
import { listJournalEntries } from '../ledger/engine';
import { runReconciliation } from '../ledger/reconcile';
import { formatMinorUnits, statusBadgeTone, truncateHash } from '../lib/format';
import { listPayments } from '../payments/service';
import { JournalEntryTable } from '../components/JournalEntryTable';

export const dynamic = 'force-dynamic';

export default async function HomePage() {
  const ledgerDb = await getDefaultLedgerDatabase();
  await ensureSeededLedger(ledgerDb);

  const payments = listPayments(ledgerDb);
  const accounts = listAccounts(ledgerDb);
  const entries = listJournalEntries(ledgerDb, 12);
  const report = runReconciliation(ledgerDb);
  const accountsById = Object.fromEntries(accounts.map((acct) => [acct.id, acct]));

  return (
    <div className="space-y-8">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-xl font-semibold tracking-tight text-[#15211c]">
            Payment State-Machine &amp; Double-Entry Overview
          </h1>
          <p className="mt-1 text-sm text-[#54635b]">
            Every payment transition atomically posts balanced minor-unit debits and credits linked by a SHA-256 hash chain.
          </p>
        </div>
        <Link
          href="/reconciliation"
          className={`rounded-md border px-3 py-1.5 font-mono text-xs font-medium ${
            report.isBalanced
              ? 'border-[#065f46]/30 bg-[#ecfdf5] text-[#065f46]'
              : 'border-rose-300 bg-rose-50 text-rose-900'
          }`}
        >
          {report.isBalanced ? 'Trial Balance Verified' : 'Audit Mismatch'} | {truncateHash(report.hashChain.headHash)}
        </Link>
      </div>

      <div className="overflow-hidden rounded-lg border border-[#e5e2d9] bg-white shadow-sm">
        <div className="flex items-center justify-between border-b border-[#e5e2d9] px-4 py-3">
          <h2 className="text-sm font-semibold text-[#15211c]">Payments ({payments.length})</h2>
          <span className="text-xs text-[#627068]">Select a payment to simulate lifecycle transitions</span>
        </div>
        <div className="overflow-x-auto">
          <table className="min-w-full divide-y divide-[#e5e2d9] text-left text-xs">
            <thead className="bg-[#f4f2ec] text-[11px] uppercase tracking-wider text-[#54635b]">
              <tr>
                <th className="px-4 py-2.5 font-semibold">Payment ID</th>
                <th className="px-4 py-2.5 font-semibold">Merchant</th>
                <th className="px-4 py-2.5 font-semibold">Status</th>
                <th className="px-4 py-2.5 font-semibold">Amount</th>
                <th className="px-4 py-2.5 font-semibold">Captured</th>
                <th className="px-4 py-2.5 font-semibold">Fee</th>
                <th className="px-4 py-2.5 font-semibold">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#eeece5]">
              {payments.map((payment) => (
                <tr key={payment.id} className="hover:bg-[#fafaf7]">
                  <td className="px-4 py-3 font-mono font-medium text-[#15211c]">{payment.id}</td>
                  <td className="px-4 py-3 text-[#37433c]">{payment.merchantName}</td>
                  <td className="px-4 py-3">
                    <span
                      className={`inline-flex rounded-full border px-2 py-0.5 text-[11px] font-semibold ${statusBadgeTone(
                        payment.status
                      )}`}
                    >
                      {payment.status}
                    </span>
                  </td>
                  <td className="px-4 py-3 font-mono tabular-nums">
                    {formatMinorUnits(payment.amount, payment.currency)}
                  </td>
                  <td className="px-4 py-3 font-mono tabular-nums">
                    {formatMinorUnits(payment.capturedAmount, payment.currency)}
                  </td>
                  <td className="px-4 py-3 font-mono tabular-nums">
                    {formatMinorUnits(payment.platformFeeAmount, payment.currency)}
                  </td>
                  <td className="px-4 py-3">
                    <Link
                      href={`/payments/${payment.id}`}
                      className="rounded border border-[#065f46]/30 bg-[#fafaf7] px-2.5 py-1 font-medium text-[#065f46] hover:bg-[#ecfdf5]"
                    >
                      Inspect
                    </Link>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      <JournalEntryTable
        entries={entries}
        accountsById={accountsById}
        chainValid={report.hashChain.valid}
      />
    </div>
  );
}
