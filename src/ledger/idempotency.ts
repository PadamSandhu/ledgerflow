import crypto from 'crypto';
import { eq } from 'drizzle-orm';
import { LedgerDatabase } from '../db/client';
import { idempotencyRecords } from '../db/schema';
import {
  IdempotencyConflictError,
  IdempotencyInFlightError,
  LedgerError,
} from './types';

export function canonicalizeValue(value: unknown): unknown {
  if (value === null || typeof value !== 'object') {
    return value;
  }
  if (Array.isArray(value)) {
    return value.map((item) => canonicalizeValue(item));
  }
  const sorted: Record<string, unknown> = {};
  const keys = Object.keys(value as Record<string, unknown>).sort();
  for (const key of keys) {
    const entry = (value as Record<string, unknown>)[key];
    if (entry !== undefined) {
      sorted[key] = canonicalizeValue(entry);
    }
  }
  return sorted;
}

export function computeRequestFingerprint(operation: string, payload: unknown): string {
  const canonicalPayload = JSON.stringify(canonicalizeValue(payload ?? {}));
  return crypto
    .createHash('sha256')
    .update(`${operation}:${canonicalPayload}`)
    .digest('hex');
}

export interface IdempotentExecutionResult<T> {
  status: number;
  body: T;
  replayed: boolean;
  requestHash: string;
}

export async function executeIdempotent<T>(
  ledgerDb: LedgerDatabase,
  options: {
    key: string;
    operation: string;
    payload: unknown;
    ttlSeconds?: number;
    successStatus?: number;
  },
  handler: () => Promise<T> | T
): Promise<IdempotentExecutionResult<T>> {
  const key = options.key.trim();
  if (!key) {
    throw new LedgerError('Idempotency-Key must be a non-empty string', 'INVALID_IDEMPOTENCY_KEY', 400);
  }

  const requestHash = computeRequestFingerprint(options.operation, options.payload);
  const nowMs = Date.now();
  const nowIso = new Date(nowMs).toISOString();
  const ttlMs = (options.ttlSeconds ?? 86400) * 1000;
  const expiresAtIso = new Date(nowMs + ttlMs).toISOString();

  const replay = ledgerDb.transaction((tx): IdempotentExecutionResult<T> | null => {
    const existing = tx
      .select()
      .from(idempotencyRecords)
      .where(eq(idempotencyRecords.key, key))
      .all()[0];

    if (existing) {
      if (existing.status === 'in_progress') {
        if (existing.expiresAt > nowIso) {
          throw new IdempotencyInFlightError(
            `Request with Idempotency-Key "${key}" is currently in progress`
          );
        }
        tx.delete(idempotencyRecords).where(eq(idempotencyRecords.key, key)).run();
      } else {
        if (existing.operation !== options.operation || existing.requestHash !== requestHash) {
          throw new IdempotencyConflictError(
            `Idempotency-Key "${key}" was already used with a different operation or payload`
          );
        }
        return {
          status: existing.responseStatus ?? 200,
          body: JSON.parse(existing.responseBody ?? 'null') as T,
          replayed: true,
          requestHash: existing.requestHash,
        };
      }
    }

    tx.insert(idempotencyRecords)
      .values({
        key,
        operation: options.operation,
        requestHash,
        status: 'in_progress',
        responseStatus: null,
        responseBody: null,
        createdAt: nowIso,
        expiresAt: expiresAtIso,
      })
      .run();

    return null;
  });

  if (replay) {
    return replay;
  }

  try {
    const body = await handler();
    const status = options.successStatus ?? 200;

    ledgerDb.transaction((tx) => {
      tx.update(idempotencyRecords)
        .set({
          status: 'completed',
          responseStatus: status,
          responseBody: JSON.stringify(body),
        })
        .where(eq(idempotencyRecords.key, key))
        .run();
    });

    return {
      status,
      body,
      replayed: false,
      requestHash,
    };
  } catch (error) {
    ledgerDb.transaction((tx) => {
      tx.delete(idempotencyRecords).where(eq(idempotencyRecords.key, key)).run();
    });
    throw error;
  }
}
