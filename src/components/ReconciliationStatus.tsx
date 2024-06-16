import React from 'react';
import { ReconciliationReport } from '../ledger/types';
import { formatMinorUnits, truncateHash } from '../lib/format';

export interface ReconciliationStatusProps {
  report: ReconciliationReport;
}

export function ReconciliationStatus({ report }: ReconciliationStatusProps) {
  const currencies = Object.entries(report.currencyTotals);

  return (
    <div className="space-y-4">
      <div
        className={`flex flex-wrap items-center justify-between gap-4 rounded-lg border p-4 ${
          report.isBalanced
            ? 'border-[#065f46]/25 bg-[#ecfdf5] text-[#064e3b]'
            : 'border-rose-300 bg-rose-50 text-rose-950'
        }`}
      >
        <div>
          <div className="text-xs font-semibold uppercase tracking-wider">
            Trial Balance &amp; Ledger Integrity
          </div>
          <div className="mt-1 text-lg font-semibold">
            {report.isBalanced
              ? 'All Debits, Credits, Cached Balances, and SHA-256 Chain Verified'
              : 'Reconciliation Discrepancy Detected'}
          </div>
          <div className="mt-1 font-mono text-xs opacity-80">
            Checked {report.entryCount} entries / {report.lineCount} lines across {report.accountCount} accounts
          </div>
        </div>
        <div className="rounded-md border border-current/20 bg-white/70 px-3 py-2 text-right font-mono text-xs">
          <div>Head Hash: {truncateHash(report.hashChain.headHash)}</div>
          <div>
            Chain Status: {report.hashChain.valid ? 'VALID' : `BROKEN AT #${report.hashChain.brokenAtSequence ?? '?'}`}
          </div>
        </div>
      </div>

      <div className="grid gap-4 md:grid-cols-3">
        <div className="rounded-lg border border-[#e5e2d9] bg-white p-4">
          <div className="text-xs font-medium uppercase tracking-wider text-[#627068]">Posted Totals</div>
          <div className="mt-2 flex items-baseline justify-between font-mono text-sm">
            <span className="text-[#4a5750]">Debits</span>
            <span className="font-semibold tabular-nums text-[#15211c]">{report.totalDebits}</span>
          </div>
          <div className="mt-1 flex items-baseline justify-between font-mono text-sm">
            <span className="text-[#4a5750]">Credits</span>
            <span className="font-semibold tabular-nums text-[#15211c]">{report.totalCredits}</span>
          </div>
        </div>

        <div className="rounded-lg border border-[#e5e2d9] bg-white p-4">
          <div className="text-xs font-medium uppercase tracking-wider text-[#627068]">Pending Hold Totals</div>
          <div className="mt-2 flex items-baseline justify-between font-mono text-sm">
            <span className="text-[#4a5750]">Pending Debits</span>
            <span className="font-semibold tabular-nums text-[#15211c]">{report.totalPendingDebits}</span>
          </div>
          <div className="mt-1 flex items-baseline justify-between font-mono text-sm">
            <span className="text-[#4a5750]">Pending Credits</span>
            <span className="font-semibold tabular-nums text-[#15211c]">{report.totalPendingCredits}</span>
          </div>
        </div>

        <div className="rounded-lg border border-[#e5e2d9] bg-white p-4">
          <div className="text-xs font-medium uppercase tracking-wider text-[#627068]">Account Drift Check</div>
          <div className="mt-2 font-mono text-2xl font-semibold tabular-nums text-[#065f46]">
            {report.accountMismatches.length}
          </div>
          <div className="mt-1 text-xs text-[#627068]">
            Cached vs raw ledger-line balance mismatches
          </div>
        </div>
      </div>

      {currencies.length > 0 && (
        <div className="overflow-hidden rounded-lg border border-[#e5e2d9] bg-white">
          <div className="border-b border-[#e5e2d9] bg-[#f4f2ec] px-4 py-2.5 text-xs font-semibold uppercase tracking-wider text-[#54635b]">
            Currency Trial Balance
          </div>
          <table className="min-w-full divide-y divide-[#e5e2d9] text-left text-xs">
            <thead className="bg-[#fafaf7] text-[11px] uppercase tracking-wider text-[#627068]">
              <tr>
                <th className="px-4 py-2">Currency</th>
                <th className="px-4 py-2">Posted Debits</th>
                <th className="px-4 py-2">Posted Credits</th>
                <th className="px-4 py-2">Pending Debits</th>
                <th className="px-4 py-2">Pending Credits</th>
                <th className="px-4 py-2">Invariant</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 font-mono">
              {currencies.map(([currency, bucket]) => {
                const balanced =
                  bucket.debits === bucket.credits && bucket.pendingDebits === bucket.pendingCredits;
                return (
                  <tr key={currency}>
                    <td className="px-4 py-2.5 font-semibold text-slate-900">{currency}</td>
                    <td className="px-4 py-2.5 tabular-nums">{formatMinorUnits(bucket.debits, currency)}</td>
                    <td className="px-4 py-2.5 tabular-nums">{formatMinorUnits(bucket.credits, currency)}</td>
                    <td className="px-4 py-2.5 tabular-nums">{formatMinorUnits(bucket.pendingDebits, currency)}</td>
                    <td className="px-4 py-2.5 tabular-nums">{formatMinorUnits(bucket.pendingCredits, currency)}</td>
                    <td className="px-4 py-2.5">
                      <span
                        className={`rounded px-2 py-0.5 text-[11px] font-semibold ${
                          balanced ? 'bg-emerald-50 text-emerald-700' : 'bg-rose-50 text-rose-700'
                        }`}
                      >
                        {balanced ? 'BALANCED' : 'UNBALANCED'}
                      </span>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
