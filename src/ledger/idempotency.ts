import crypto from 'crypto';
import { RawLedgerDatabase } from '../db/client';
import { IdempotencyConflictError, IdempotencyInFlightError, LedgerError } from './types';

export function canonicalizeValue(value: unknown): unknown {
  if (value === null || typeof value !== 'object') {
    return value;
  }
  if (Array.isArray(value)) {
    return value.map((item) => canonicalizeValue(item));
  }
  const sorted: Record<string, unknown> = {};
  for (const key of Object.keys(value as Record<string, unknown>).sort()) {
    const entry = (value as Record<string, unknown>)[key];
    if (entry !== undefined) {
      sorted[key] = canonicalizeValue(entry);
    }
  }
  return sorted;
}

export function computeRequestFingerprint(operation: string, payload: unknown): string {
  const canonicalPayload = JSON.stringify(canonicalizeValue(payload ?? {}));
  return crypto.createHash('sha256').update(`${operation}:${canonicalPayload}`).digest('hex');
}

export async function executeIdempotent<T>(
  db: RawLedgerDatabase,
  options: { key: string; operation: string; payload: unknown; ttlSeconds?: number; successStatus?: number },
  handler: () => Promise<T> | T
): Promise<{ status: number; body: T; replayed: boolean; requestHash: string }> {
  const key = options.key.trim();
  if (!key) {
    throw new LedgerError('Idempotency-Key must be non-empty', 'INVALID_IDEMPOTENCY_KEY', 400);
  }
  const requestHash = computeRequestFingerprint(options.operation, options.payload);
  const nowIso = new Date().toISOString();
  const expiresAtIso = new Date(Date.now() + (options.ttlSeconds ?? 86400) * 1000).toISOString();

  const replay = db.transaction(() => {
    const stmt = db.raw.prepare('SELECT * FROM idempotency_records WHERE key = ?');
    stmt.bind([key]);
    if (stmt.step()) {
      const existing = stmt.getAsObject();
      stmt.free();
      if (existing.status === 'in_progress') {
        if (String(existing.expires_at) > nowIso) {
          throw new IdempotencyInFlightError(`Request "${key}" in progress`);
        }
        db.raw.run('DELETE FROM idempotency_records WHERE key = ?', [key]);
      } else {
      if (existing.operation !== options.operation || existing.request_hash !== requestHash) {
        throw new IdempotencyConflictError(`Idempotency-Key "${key}" conflict`);
      }
      return {
        status: Number(existing.response_status ?? 200),
        body: JSON.parse(String(existing.response_body ?? 'null')) as T,
        replayed: true,
        requestHash: String(existing.request_hash),
      };
      }
    }
    stmt.free();

    db.raw.run(
      'INSERT INTO idempotency_records (key, operation, request_hash, status, created_at, expires_at) VALUES (?, ?, ?, ?, ?, ?)',
      [key, options.operation, requestHash, 'in_progress', nowIso, expiresAtIso]
    );
    return null;
  });

  if (replay) return replay;

  try {
    const body = await handler();
    const status = options.successStatus ?? 200;
    db.raw.run('UPDATE idempotency_records SET status = ?, response_status = ?, response_body = ? WHERE key = ?', [
      'completed',
      status,
      JSON.stringify(body),
      key,
    ]);
    return { status, body, replayed: false, requestHash };
  } catch (err) {
    db.raw.run('DELETE FROM idempotency_records WHERE key = ?', [key]);
    throw err;
  }
}
