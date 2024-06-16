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
      <body className="min-h-screen bg-[#fafaf7] text-[#15211c]">
        <header className="border-t-[3px] border-t-[#065f46] border-b border-b-[#e5e2d9] bg-[#fdfdf9]">
          <div className="mx-auto flex max-w-6xl items-center justify-between px-4 py-3.5 sm:px-6">
            <Link href="/" className="font-mono text-sm tracking-tight">
              <span className="font-bold text-[#065f46]">ledgerflow</span>
              <span className="ml-1.5 text-xs font-normal text-[#627068]">// double-entry</span>
            </Link>
            <nav className="flex items-center gap-6 text-xs font-medium text-[#4a5750]">
              <Link href="/" className="transition-colors hover:text-[#065f46]">
                Payments
              </Link>
              <Link href="/accounts" className="transition-colors hover:text-[#065f46]">
                Chart of Accounts
              </Link>
              <Link href="/reconciliation" className="transition-colors hover:text-[#065f46]">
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
