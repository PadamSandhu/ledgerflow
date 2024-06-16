import React from 'react';
import { JournalEntryWithLines, LedgerAccount } from '../ledger/types';
import { formatMinorUnits, truncateHash } from '../lib/format';

export interface JournalEntryTableProps {
  entries: JournalEntryWithLines[];
  accountsById?: Record<string, LedgerAccount>;
  chainValid?: boolean;
}

export function JournalEntryTable({
  entries,
  accountsById = {},
  chainValid = true,
}: JournalEntryTableProps) {
  return (
    <div className="overflow-hidden rounded-lg border border-[#e5e2d9] bg-white shadow-sm">
      <div className="flex items-center justify-between border-b border-[#e5e2d9] px-4 py-3">
        <div>
          <h3 className="text-sm font-semibold text-[#15211c]">Immutable Journal Ledger</h3>
          <p className="text-xs text-[#627068]">
            Double-entry postings linked by SHA-256 tamper-evident sequence digests
          </p>
        </div>
        <span
          className={`inline-flex items-center rounded-full border px-2.5 py-0.5 text-xs font-medium ${
            chainValid
              ? 'border-[#065f46]/30 bg-[#ecfdf5] text-[#065f46]'
              : 'border-rose-300 bg-rose-50 text-rose-800'
          }`}
        >
          {chainValid ? 'SHA-256 Chain Verified' : 'Chain Integrity Alert'}
        </span>
      </div>

      {entries.length === 0 ? (
        <div className="p-6 text-center text-sm text-[#627068]">No journal entries posted yet.</div>
      ) : (
        <div className="overflow-x-auto">
          <table className="min-w-full divide-y divide-[#e5e2d9] text-left text-xs">
            <thead className="bg-[#f4f2ec] text-[11px] uppercase tracking-wider text-[#54635b]">
              <tr>
                <th className="px-4 py-2.5 font-semibold">Seq</th>
                <th className="px-4 py-2.5 font-semibold">Reference / Description</th>
                <th className="px-4 py-2.5 font-semibold">Postings</th>
                <th className="px-4 py-2.5 font-semibold">Kind</th>
                <th className="px-4 py-2.5 font-semibold">Hash Chain</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#eeece5]">
              {entries.map((entry) => (
                <tr key={entry.id} className="align-top hover:bg-[#fafaf7]">
                  <td className="px-4 py-3 font-mono font-semibold text-[#065f46]">#{entry.sequence}</td>
                  <td className="px-4 py-3">
                    <div className="font-mono text-[#15211c]">{entry.reference}</div>
                    <div className="mt-0.5 text-[#4a5750]">{entry.description}</div>
                    <div className="mt-1 font-mono text-[11px] text-[#7a867f]">{entry.postedAt}</div>
                  </td>
                  <td className="px-4 py-3">
                    <ul className="space-y-1">
                      {entry.lines.map((line) => {
                        const acct = accountsById[line.accountId];
                        const label = acct ? `${acct.code} ${acct.name}` : line.accountId;
                        return (
                          <li key={line.id} className="flex items-center justify-between gap-4 font-mono">
                            <span className="text-[#37433c]">
                              <span
                                className={`mr-1.5 inline-block w-12 rounded border px-1 py-0.5 text-center text-[10px] font-semibold uppercase ${
                                  line.side === 'debit'
                                    ? 'border-[#065f46]/25 bg-[#ecfdf5] text-[#065f46]'
                                    : 'border-amber-200 bg-amber-50 text-amber-900'
                                }`}
                              >
                                {line.side}
                              </span>
                              {label}
                            </span>
                            <span className="tabular-nums text-[#15211c]">
                              {formatMinorUnits(line.amount, line.currency)}
                            </span>
                          </li>
                        );
                      })}
                    </ul>
                  </td>
                  <td className="px-4 py-3">
                    <span
                      className={`rounded border px-2 py-0.5 font-mono text-[11px] ${
                        entry.entryKind === 'posted'
                          ? 'border-[#d6d3c8] bg-[#f4f2ec] text-[#37433c]'
                          : 'border-amber-300 bg-amber-50 text-amber-900'
                      }`}
                    >
                      {entry.entryKind}
                    </span>
                  </td>
                  <td className="px-4 py-3 font-mono text-[11px] text-[#54635b]">
                    <div>hash: {truncateHash(entry.entryHash)}</div>
                    <div className="text-[#7a867f]">prev: {truncateHash(entry.prevHash)}</div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
