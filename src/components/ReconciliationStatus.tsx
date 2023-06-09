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
            ? 'border-emerald-300 bg-emerald-50 text-emerald-950'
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
        <div className="rounded-lg border border-slate-200 bg-white p-4">
          <div className="text-xs font-medium uppercase tracking-wider text-slate-500">Posted Totals</div>
          <div className="mt-2 flex items-baseline justify-between font-mono text-sm">
            <span className="text-slate-600">Debits</span>
            <span className="font-semibold tabular-nums text-slate-900">{report.totalDebits}</span>
          </div>
          <div className="mt-1 flex items-baseline justify-between font-mono text-sm">
            <span className="text-slate-600">Credits</span>
            <span className="font-semibold tabular-nums text-slate-900">{report.totalCredits}</span>
          </div>
        </div>

        <div className="rounded-lg border border-slate-200 bg-white p-4">
          <div className="text-xs font-medium uppercase tracking-wider text-slate-500">Pending Hold Totals</div>
          <div className="mt-2 flex items-baseline justify-between font-mono text-sm">
            <span className="text-slate-600">Pending Debits</span>
            <span className="font-semibold tabular-nums text-slate-900">{report.totalPendingDebits}</span>
          </div>
          <div className="mt-1 flex items-baseline justify-between font-mono text-sm">
            <span className="text-slate-600">Pending Credits</span>
            <span className="font-semibold tabular-nums text-slate-900">{report.totalPendingCredits}</span>
          </div>
        </div>

        <div className="rounded-lg border border-slate-200 bg-white p-4">
          <div className="text-xs font-medium uppercase tracking-wider text-slate-500">Account Drift Check</div>
          <div className="mt-2 font-mono text-2xl font-semibold tabular-nums text-slate-900">
            {report.accountMismatches.length}
          </div>
          <div className="mt-1 text-xs text-slate-500">
            Cached vs raw ledger-line balance mismatches
          </div>
        </div>
      </div>
    </div>
  );
}
