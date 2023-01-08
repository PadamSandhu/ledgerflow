import crypto from 'crypto';
import { BalanceSide, EntryKind, HashChainVerification, JournalEntryWithLines } from './types';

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

export function verifyHashChain(entries: JournalEntryWithLines[]): HashChainVerification {
  const ordered = [...entries].sort((a, b) => a.sequence - b.sequence);
  let expectedPrevHash = GENESIS_HASH;
  let expectedSequence = 1;

  for (const entry of ordered) {
    if (entry.sequence !== expectedSequence || entry.prevHash !== expectedPrevHash) {
      return {
        valid: false,
        checkedCount: expectedSequence - 1,
        brokenAtSequence: entry.sequence,
        reason: `Broken link at sequence ${entry.sequence}`,
        headHash: expectedPrevHash,
      };
    }

    const recomputed = computeEntryHash({
      id: entry.id,
      sequence: entry.sequence,
      reference: entry.reference,
      description: entry.description,
      currency: entry.currency,
      entryKind: entry.entryKind,
      postedAt: entry.postedAt,
      prevHash: entry.prevHash,
      lines: entry.lines.map((l) => ({
        accountId: l.accountId,
        side: l.side,
        amount: l.amount,
        currency: l.currency,
        entryKind: l.entryKind,
      })),
    });

    if (recomputed !== entry.entryHash) {
      return {
        valid: false,
        checkedCount: expectedSequence - 1,
        brokenAtSequence: entry.sequence,
        reason: `Digest mismatch at sequence ${entry.sequence}`,
        headHash: expectedPrevHash,
      };
    }

    expectedPrevHash = entry.entryHash;
    expectedSequence += 1;
  }

  return { valid: true, checkedCount: ordered.length, headHash: expectedPrevHash };
}
