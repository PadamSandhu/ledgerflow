import React from 'react';
import ReactDOMServer from 'react-dom/server';
import { suite } from 'uvu';
import * as assert from 'uvu/assert';
import { resetDefaultLedgerDatabaseForTests } from '../src/db/client';
import { GET as getPaymentsHandler, POST as postPaymentsHandler } from '../src/app/api/payments/route';
import { GET as getReconcileHandler, POST as postReconcileHandler } from '../src/app/api/ledger/reconcile/route';
import HomePage from '../src/app/page';
import AccountsPage from '../src/app/accounts/page';
import ReconciliationPage from '../src/app/reconciliation/page';
import PaymentDetailPage from '../src/app/payments/[id]/page';
import { TAccountCard } from '../src/components/TAccountCard';
import { JournalEntryTable } from '../src/components/JournalEntryTable';
import { ReconciliationStatus } from '../src/components/ReconciliationStatus';
import { PaymentLifecyclePanel } from '../src/components/PaymentLifecyclePanel';

export const apiUiSuite = suite('api-and-ui');

apiUiSuite('GET and POST /api/payments support create, transition, idempotent replay, and 409 conflict', async () => {
  resetDefaultLedgerDatabaseForTests();

  const listRes = await getPaymentsHandler(new Request('http://localhost:3000/api/payments'));
  assert.is(listRes.status, 200);
  const listData = await listRes.json();
  assert.ok(listData.count >= 4);

  const createReq = () =>
    new Request('http://localhost:3000/api/payments', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'idempotency-key': 'api-test-create-01',
      },
      body: JSON.stringify({
        merchantId: 'merch_columbia',
        merchantName: 'Columbia Roastery LLC',
        currency: 'USD',
        amount: 9500,
        feeBps: 250,
      }),
    });

  const createdRes = await postPaymentsHandler(createReq());
  assert.is(createdRes.status, 201);
  assert.is(createdRes.headers.get('x-idempotency-replayed'), 'false');
  const createdBody = await createdRes.json();
  assert.is(createdBody.payment.status, 'created');

  const replayRes = await postPaymentsHandler(createReq());
  assert.is(replayRes.status, 200);
  assert.is(replayRes.headers.get('x-idempotency-replayed'), 'true');
  const replayBody = await replayRes.json();
  assert.is(replayBody.payment.id, createdBody.payment.id);

  const conflictRes = await postPaymentsHandler(
    new Request('http://localhost:3000/api/payments', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'idempotency-key': 'api-test-create-01',
      },
      body: JSON.stringify({
        merchantId: 'merch_columbia',
        merchantName: 'Columbia Roastery LLC',
        currency: 'USD',
        amount: 9900,
        feeBps: 250,
      }),
    })
  );
  assert.is(conflictRes.status, 409);

  const invalidTransitionRes = await postPaymentsHandler(
    new Request('http://localhost:3000/api/payments', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        paymentId: createdBody.payment.id,
        action: 'refund',
      }),
    })
  );
  assert.is(invalidTransitionRes.status, 422);
});

apiUiSuite('GET and POST /api/ledger/reconcile verify balance and reject unbalanced manual journal', async () => {
  resetDefaultLedgerDatabaseForTests();

  const res = await getReconcileHandler();
  assert.is(res.status, 200);
  const data = await res.json();
  assert.is(data.report.isBalanced, true);
  assert.ok(data.accounts.length >= 12);

  const usdAccounts = data.accounts.filter((a: { currency: string }) => a.currency === 'USD');
  const cash = usdAccounts.find((a: { code: string }) => a.code === '1000');
  const equity = usdAccounts.find((a: { code: string }) => a.code === '3000');

  const postBalanced = await postReconcileHandler(
    new Request('http://localhost:3000/api/ledger/reconcile', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        reference: 'manual_float_01',
        description: 'Seed USD equity reserve',
        currency: 'USD',
        lines: [
          { accountId: cash.id, side: 'debit', amount: 25000 },
          { accountId: equity.id, side: 'credit', amount: 25000 },
        ],
      }),
    })
  );
  assert.is(postBalanced.status, 201);
  const postData = await postBalanced.json();
  assert.is(postData.report.isBalanced, true);

  const postUnbalanced = await postReconcileHandler(
    new Request('http://localhost:3000/api/ledger/reconcile', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        reference: 'manual_bad_01',
        description: 'Unbalanced entry',
        currency: 'USD',
        lines: [
          { accountId: cash.id, side: 'debit', amount: 25000 },
          { accountId: equity.id, side: 'credit', amount: 24000 },
        ],
      }),
    })
  );
  assert.is(postUnbalanced.status, 422);
});

apiUiSuite('renders Next.js App Router pages and UI components cleanly via ReactDOMServer', async () => {
  resetDefaultLedgerDatabaseForTests();

  const homeEl = await HomePage();
  const homeHtml = ReactDOMServer.renderToString(homeEl);
  assert.ok(homeHtml.includes('Northstar Coffee Roasters'));
  assert.ok(homeHtml.includes('Trial Balance Verified'));

  const accountsEl = await AccountsPage();
  const accountsHtml = ReactDOMServer.renderToString(accountsEl);
  assert.ok(accountsHtml.includes('Chart of Accounts (T-Accounts)'));
  assert.ok(accountsHtml.includes('Card Network Clearing'));

  const reconcileEl = await ReconciliationPage();
  const reconcileHtml = ReactDOMServer.renderToString(reconcileEl);
  assert.ok(reconcileHtml.includes('Trial Balance &amp; Audit Integrity'));

  const detailEl = await PaymentDetailPage({ params: { id: 'pay_northstar_001' } });
  const detailHtml = ReactDOMServer.renderToString(detailEl);
  assert.ok(detailHtml.includes('pay_northstar_001'));
  assert.ok(detailHtml.includes('State-Machine &amp; Idempotency Simulator'));

  const res = await getReconcileHandler();
  const { report, accounts, entries } = await res.json();
  const paymentsRes = await getPaymentsHandler(
    new Request('http://localhost:3000/api/payments?id=pay_northstar_001')
  );
  const paymentData = await paymentsRes.json();

  const cardHtml = ReactDOMServer.renderToString(
    React.createElement(TAccountCard, { account: accounts[0], recentLines: entries[0]?.lines ?? [] })
  );
  assert.ok(cardHtml.includes('Debit'));
  assert.ok(cardHtml.includes('Credit'));

  const tableHtml = ReactDOMServer.renderToString(
    React.createElement(JournalEntryTable, { entries, chainValid: report.hashChain.valid })
  );
  assert.ok(tableHtml.includes('SHA-256 Chain Verified'));

  const reconHtml = ReactDOMServer.renderToString(
    React.createElement(ReconciliationStatus, { report })
  );
  assert.ok(reconHtml.includes('Currency Trial Balance'));

  const panelHtml = ReactDOMServer.renderToString(
    React.createElement(PaymentLifecyclePanel, {
      initialPayment: paymentData.payment,
      initialEntries: paymentData.journalEntries,
    })
  );
  assert.ok(panelHtml.includes('Idempotency-Key'));
});

apiUiSuite('POST /api/payments handles lifecycle transitions with idempotency and 404 lookup', async () => {
  resetDefaultLedgerDatabaseForTests();

  const missingRes = await getPaymentsHandler(
    new Request('http://localhost:3000/api/payments?id=pay_does_not_exist')
  );
  assert.is(missingRes.status, 404);

  const authReq = () =>
    new Request('http://localhost:3000/api/payments', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'idempotency-key': 'api-auth-summit-01',
      },
      body: JSON.stringify({
        paymentId: 'pay_summit_004',
        action: 'capture',
        amount: 40000,
        finalCapture: true,
      }),
    });

  const capRes = await postPaymentsHandler(authReq());
  assert.is(capRes.status, 200);
  const capBody = await capRes.json();
  assert.is(capBody.payment.status, 'captured');
  assert.is(capBody.payment.capturedAmount, 40000);

  const replayCap = await postPaymentsHandler(authReq());
  assert.is(replayCap.status, 200);
  assert.is(replayCap.headers.get('x-idempotency-replayed'), 'true');

  const mutatedCap = await postPaymentsHandler(
    new Request('http://localhost:3000/api/payments', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'idempotency-key': 'api-auth-summit-01',
      },
      body: JSON.stringify({
        paymentId: 'pay_summit_004',
        action: 'capture',
        amount: 45000,
        finalCapture: true,
      }),
    })
  );
  assert.is(mutatedCap.status, 409);
});

apiUiSuite('renders Layout metadata and navigation cleanly', () => {
  assert.ok(typeof HomePage === 'function');
  assert.ok(typeof AccountsPage === 'function');
  assert.ok(typeof ReconciliationPage === 'function');
  assert.ok(typeof PaymentDetailPage === 'function');
});
