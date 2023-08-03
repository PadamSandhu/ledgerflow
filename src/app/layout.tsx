import React from 'react';
import Link from 'next/link';
import './globals.css';

export const metadata = {
  title: 'LedgerFlow — Double-Entry Ledger & Payment State Machine',
  description:
    'Double-entry financial ledger and idempotent payment state-machine explorer built with Next.js App Router and Drizzle ORM.',
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body className="min-h-screen bg-slate-50 text-slate-900">
        <header className="border-b border-slate-200 bg-white">
          <div className="mx-auto flex max-w-6xl items-center justify-between px-4 py-3.5 sm:px-6">
            <Link href="/" className="flex items-center gap-2.5">
              <span className="inline-flex h-7 w-7 items-center justify-center rounded bg-slate-900 font-mono text-xs font-bold text-white">
                LF
              </span>
              <span className="text-sm font-semibold tracking-tight text-slate-900">LedgerFlow</span>
            </Link>
            <nav className="flex items-center gap-5 text-xs font-medium text-slate-600">
              <Link href="/" className="hover:text-slate-900">
                Payments
              </Link>
              <Link href="/accounts" className="hover:text-slate-900">
                Chart of Accounts
              </Link>
              <Link href="/reconciliation" className="hover:text-slate-900">
                Reconciliation
              </Link>
            </nav>
          </div>
        </header>
        <main className="mx-auto max-w-6xl px-4 py-8 sm:px-6">{children}</main>
      </body>
    </html>
  );
}
