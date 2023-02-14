import crypto from 'crypto';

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
