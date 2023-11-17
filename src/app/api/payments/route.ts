import { z } from 'zod';
import { getDefaultLedgerDatabase } from '../../../db/client';
import { ensureSeededLedger } from '../../../db/seed-data';
import { LedgerError } from '../../../ledger/types';
import {
  createPayment,
  getPayment,
  getPaymentJournalEntries,
  listPayments,
  transitionPayment,
} from '../../../payments/service';

export const dynamic = 'force-dynamic';

const createSchema = z.object({
  merchantId: z.string().min(1),
  merchantName: z.string().min(1),
  currency: z.string().length(3).default('USD'),
  amount: z.number().int().positive(),
  feeBps: z.number().int().min(0).max(5000).optional(),
});

const transitionSchema = z.object({
  paymentId: z.string().min(1),
  action: z.enum([
    'authorize',
    'capture',
    'settle',
    'refund',
    'dispute',
    'resolve_dispute_won',
    'resolve_dispute_lost',
  ]),
  amount: z.number().int().positive().optional(),
  finalCapture: z.boolean().optional(),
  feePolicy: z.enum(['proportional', 'retain_fee']).optional(),
  disputeFee: z.number().int().min(0).optional(),
});

function jsonResponse(body: unknown, status = 200, headers?: Record<string, string>): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'content-type': 'application/json',
      ...headers,
    },
  });
}

function handleError(error: unknown): Response {
  if (error instanceof LedgerError) {
    return jsonResponse({ error: error.message, code: error.code }, error.httpStatus);
  }
  if (error instanceof z.ZodError) {
    return jsonResponse({ error: 'Invalid request payload', issues: error.issues }, 400);
  }
  const message = error instanceof Error ? error.message : 'Internal server error';
  return jsonResponse({ error: message, code: 'INTERNAL_ERROR' }, 500);
}

export async function GET(request: Request): Promise<Response> {
  try {
    const ledgerDb = await getDefaultLedgerDatabase();
    await ensureSeededLedger(ledgerDb);
    const url = new URL(request.url);
    const paymentId = url.searchParams.get('id');

    if (paymentId) {
      const payment = getPayment(ledgerDb, paymentId);
      const journalEntries = getPaymentJournalEntries(ledgerDb, paymentId);
      return jsonResponse({ payment, journalEntries });
    }

    const items = listPayments(ledgerDb);
    return jsonResponse({ payments: items, count: items.length });
  } catch (error) {
    return handleError(error);
  }
}

export async function POST(request: Request): Promise<Response> {
  try {
    const ledgerDb = await getDefaultLedgerDatabase();
    await ensureSeededLedger(ledgerDb);
    const idempotencyKey = request.headers.get('idempotency-key') ?? undefined;
    const rawBody = await request.json();

    if (rawBody && typeof rawBody === 'object' && 'action' in rawBody && 'paymentId' in rawBody) {
      const parsed = transitionSchema.parse(rawBody);
      const result = await transitionPayment(
        ledgerDb,
        parsed.paymentId,
        {
          action: parsed.action,
          amount: parsed.amount,
          finalCapture: parsed.finalCapture,
          feePolicy: parsed.feePolicy,
          disputeFee: parsed.disputeFee,
        },
        idempotencyKey
      );
      return jsonResponse(
        {
          payment: result.payment,
          journalEntries: result.journalEntries,
          replayed: result.replayed,
        },
        200,
        { 'x-idempotency-replayed': String(result.replayed) }
      );
    }

    const parsed = createSchema.parse(rawBody);
    const result = await createPayment(ledgerDb, parsed, idempotencyKey);
    return jsonResponse(
      {
        payment: result.payment,
        journalEntries: result.journalEntries,
        replayed: result.replayed,
      },
      result.replayed ? 200 : 201,
      { 'x-idempotency-replayed': String(result.replayed) }
    );
  } catch (error) {
    return handleError(error);
  }
}
