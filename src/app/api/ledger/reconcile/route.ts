import { z } from 'zod';
import { getDefaultLedgerDatabase } from '../../../../db/client';
import { ensureSeededLedger } from '../../../../db/seed-data';
import { listAccounts } from '../../../../ledger/accounts';
import { listJournalEntries, postJournalEntry } from '../../../../ledger/engine';
import { executeIdempotent } from '../../../../ledger/idempotency';
import { runReconciliation } from '../../../../ledger/reconcile';
import { LedgerError } from '../../../../ledger/types';

export const dynamic = 'force-dynamic';

const journalRequestSchema = z.object({
  reference: z.string().min(1),
  description: z.string().min(1),
  currency: z.string().length(3),
  entryKind: z.enum(['posted', 'pending']).optional(),
  lines: z
    .array(
      z.object({
        accountId: z.string().min(1),
        side: z.enum(['debit', 'credit']),
        amount: z.number().int().positive(),
        currency: z.string().length(3).optional(),
      })
    )
    .min(2),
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
    return jsonResponse({ error: 'Invalid journal entry payload', issues: error.issues }, 400);
  }
  const message = error instanceof Error ? error.message : 'Internal server error';
  return jsonResponse({ error: message, code: 'INTERNAL_ERROR' }, 500);
}

export async function GET(): Promise<Response> {
  try {
    const ledgerDb = await getDefaultLedgerDatabase();
    await ensureSeededLedger(ledgerDb);
    const report = runReconciliation(ledgerDb);
    const accounts = listAccounts(ledgerDb);
    const entries = listJournalEntries(ledgerDb, 50);

    return jsonResponse({
      report,
      accounts,
      entries,
    });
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

    if (rawBody && typeof rawBody === 'object' && rawBody.verifyOnly === true) {
      const report = runReconciliation(ledgerDb);
      return jsonResponse({ report });
    }

    const parsed = journalRequestSchema.parse(rawBody);

    if (idempotencyKey) {
      const executed = await executeIdempotent(
        ledgerDb,
        {
          key: idempotencyKey,
          operation: 'ledger:post_journal',
          payload: parsed,
          successStatus: 201,
        },
        () => {
          const entry = postJournalEntry(ledgerDb, parsed);
          const report = runReconciliation(ledgerDb);
          return { entry, report };
        }
      );
      return jsonResponse(
        {
          ...executed.body,
          replayed: executed.replayed,
        },
        executed.replayed ? 200 : 201,
        { 'x-idempotency-replayed': String(executed.replayed) }
      );
    }

    const entry = postJournalEntry(ledgerDb, parsed);
    const report = runReconciliation(ledgerDb);
    return jsonResponse({ entry, report, replayed: false }, 201);
  } catch (error) {
    return handleError(error);
  }
}
