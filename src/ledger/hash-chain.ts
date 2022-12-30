import crypto from 'crypto';
import { BalanceSide, EntryKind } from './types';

export const GENESIS_HASH = '0'.repeat(64);

export interface HashableLine {
  accountId: string;
  side: BalanceSide;
  amount: number;
  currency: string;
  entryKind: EntryKind;
}

export interface HashableJournalPayload {
  id: string;
  sequence: number;
  reference: string;
  description: string;
  currency: string;
  entryKind: EntryKind;
  postedAt: string;
  prevHash: string;
  lines: HashableLine[];
}

export function canonicalizeEntryPayload(input: HashableJournalPayload): string {
  return JSON.stringify({
    id: input.id,
    sequence: input.sequence,
    reference: input.reference,
    description: input.description,
    currency: input.currency,
    entryKind: input.entryKind,
    postedAt: input.postedAt,
    prevHash: input.prevHash,
    lines: input.lines,
  });
}

export function computeEntryHash(input: HashableJournalPayload): string {
  return crypto.createHash('sha256').update(canonicalizeEntryPayload(input)).digest('hex');
}
