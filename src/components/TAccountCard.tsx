import React from 'react';
import { LedgerAccount, LedgerLineRecord } from '../ledger/types';
import { formatMinorUnits } from '../lib/format';

export interface TAccountCardProps {
  account: LedgerAccount;
  recentLines?: LedgerLineRecord[];
}

export function TAccountCard({ account, recentLines = [] }: TAccountCardProps) {
  const debits = recentLines.filter((line) => line.accountId === account.id && line.side === 'debit');
  const credits = recentLines.filter((line) => line.accountId === account.id && line.side === 'credit');

  return (
    <div className="rounded-lg border border-[#e5e2d9] bg-white shadow-sm">
      <div className="flex items-start justify-between border-b border-[#e5e2d9] px-4 py-3">
        <div>
          <div className="flex items-center gap-2">
            <span className="rounded bg-[#ecfdf5] px-1.5 py-0.5 font-mono text-xs font-semibold text-[#065f46]">
              {account.code}
            </span>
            <span className="text-xs font-medium uppercase tracking-wide text-[#627068]">
              {account.type}
            </span>
            <span className="rounded border border-[#e5e2d9] px-1.5 py-0.5 text-[11px] font-medium text-[#54635b]">
              normal: {account.normalSide}
            </span>
          </div>
          <h3 className="mt-1 text-sm font-semibold text-[#15211c]">{account.name}</h3>
        </div>
        <div className="text-right">
          <div className="font-mono text-base font-semibold tabular-nums text-[#15211c]">
            {formatMinorUnits(account.postedBalance, account.currency)}
          </div>
          <div className="font-mono text-xs tabular-nums text-[#627068]">
            pending: {formatMinorUnits(account.pendingBalance, account.currency)}
          </div>
        </div>
      </div>

      <div className="grid grid-cols-2 divide-x divide-[#e5e2d9] text-xs">
        <div className="p-3">
          <div className="mb-1.5 flex items-center justify-between font-medium uppercase tracking-wider text-slate-500">
            <span>Debit</span>
            {account.normalSide === 'debit' && <span className="text-[10px] text-emerald-700">+</span>}
          </div>
          {debits.length === 0 ? (
            <p className="text-slate-400">No recent debits</p>
          ) : (
            <ul className="space-y-1">
              {debits.slice(0, 4).map((line) => (
                <li key={line.id} className="flex items-center justify-between font-mono tabular-nums">
                  <span className="text-slate-500">{line.entryKind}</span>
                  <span className="text-slate-800">{formatMinorUnits(line.amount, line.currency)}</span>
                </li>
              ))}
            </ul>
          )}
        </div>

        <div className="p-3">
          <div className="mb-1.5 flex items-center justify-between font-medium uppercase tracking-wider text-slate-500">
            <span>Credit</span>
            {account.normalSide === 'credit' && <span className="text-[10px] text-emerald-700">+</span>}
          </div>
          {credits.length === 0 ? (
            <p className="text-slate-400">No recent credits</p>
          ) : (
            <ul className="space-y-1">
              {credits.slice(0, 4).map((line) => (
                <li key={line.id} className="flex items-center justify-between font-mono tabular-nums">
                  <span className="text-slate-500">{line.entryKind}</span>
                  <span className="text-slate-800">{formatMinorUnits(line.amount, line.currency)}</span>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>

      <div className="flex items-center justify-between border-t border-[#eeece5] bg-[#f4f2ec] px-4 py-1.5 text-[11px] text-[#54635b]">
        <span>{account.allowNegative ? 'Overdraft permitted' : 'Overdraft guarded'}</span>
        <span className="font-mono">v{account.version}</span>
      </div>
    </div>
  );
}
