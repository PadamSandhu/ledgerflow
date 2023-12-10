import React from 'react';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { getDefaultLedgerDatabase } from '../../../db/client';
import { ensureSeededLedger } from '../../../db/seed-data';
import { listAccounts } from '../../../ledger/accounts';
import { LedgerError } from '../../../ledger/types';
import { getPayment, getPaymentJournalEntries } from '../../../payments/service';
import { PaymentLifecyclePanel } from '../../../components/PaymentLifecyclePanel';

export const dynamic = 'force-dynamic';

export default async function PaymentDetailPage({ params }: { params: { id: string } }) {
  const ledgerDb = await getDefaultLedgerDatabase();
  await ensureSeededLedger(ledgerDb);

  let payment;
  try {
    payment = getPayment(ledgerDb, params.id);
  } catch (err) {
    if (err instanceof LedgerError && err.httpStatus === 404) {
      notFound();
    }
    throw err;
  }

  const journalEntries = getPaymentJournalEntries(ledgerDb, payment.id);
  const accounts = listAccounts(ledgerDb, payment.currency);
  const accountsById = Object.fromEntries(accounts.map((acct) => [acct.id, acct]));

  return (
    <div className="space-y-6">
      <div className="flex items-center gap-2 text-xs text-slate-500">
        <Link href="/" className="hover:text-slate-900">
          Payments
        </Link>
        <span>/</span>
        <span className="font-mono text-slate-800">{payment.id}</span>
      </div>

      <PaymentLifecyclePanel
        initialPayment={payment}
        initialEntries={journalEntries}
        accountsById={accountsById}
      />
    </div>
  );
}
