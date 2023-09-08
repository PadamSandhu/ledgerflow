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

