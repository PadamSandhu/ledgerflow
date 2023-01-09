export type AccountType = 'asset' | 'liability' | 'equity' | 'revenue' | 'expense';
export type BalanceSide = 'debit' | 'credit';
export type EntryKind = 'posted' | 'pending';

export type PaymentStatus =
  | 'created'
  | 'authorized'
  | 'captured'
  | 'settled'
  | 'refunded'
  | 'disputed'
  | 'dispute_won'
  | 'dispute_lost';

export type PaymentAction =
  | 'authorize'
  | 'capture'
  | 'settle'
  | 'refund'
  | 'dispute'
  | 'resolve_dispute_won'
  | 'resolve_dispute_lost';

export type FeeRefundPolicy = 'proportional' | 'retain_fee';

export interface LedgerAccount {
  id: string;
  code: string;
  name: string;
  type: AccountType;
  normalSide: BalanceSide;
  currency: string;
  postedBalance: number;
  pendingBalance: number;
  allowNegative: boolean;
  version: number;
  createdAt: string;
  updatedAt: string;
}

export interface JournalLineInput {
  accountId: string;
  side: BalanceSide;
  amount: number;
  currency?: string;
}

export interface FxClearingPair {
  sourceCurrency: string;
  targetCurrency: string;
  sourceClearingAccountId: string;
  targetClearingAccountId: string;
}

export interface PostJournalRequest {
  id?: string;
  reference: string;
  description: string;
  currency: string;
  entryKind?: EntryKind;
  postedAt?: string;
  lines: JournalLineInput[];
  expectedVersions?: Record<string, number>;
  fxPair?: FxClearingPair;
}

export interface LedgerLineRecord {
  id: string;
  journalEntryId: string;
  accountId: string;
  side: BalanceSide;
  amount: number;
  currency: string;
  entryKind: EntryKind;
  createdAt: string;
}

export interface JournalEntryRecord {
  id: string;
  sequence: number;
  reference: string;
  description: string;
  currency: string;
  entryKind: EntryKind;
  prevHash: string;
  entryHash: string;
  postedAt: string;
}

export interface JournalEntryWithLines extends JournalEntryRecord {
  lines: LedgerLineRecord[];
}

export interface AccountReconciliationMismatch {
  accountId: string;
  code: string;
  cachedPosted: number;
  computedPosted: number;
  cachedPending: number;
  computedPending: number;
}

export interface HashChainVerification {
  valid: boolean;
  checkedCount: number;
  brokenAtSequence?: number;
  reason?: string;
  headHash: string;
}

export interface ReconciliationReport {
  isBalanced: boolean;
  totalDebits: number;
  totalCredits: number;
  totalPendingDebits: number;
  totalPendingCredits: number;
  currencyTotals: Record<string, { debits: number; credits: number; pendingDebits: number; pendingCredits: number }>;
  accountCount: number;
  entryCount: number;
  lineCount: number;
  accountMismatches: AccountReconciliationMismatch[];
  hashChain: HashChainVerification;
  checkedAt: string;
}

export interface PaymentRecord {
  id: string;
  merchantId: string;
  merchantName: string;
  currency: string;
  amount: number;
  authorizedAmount: number;
  holdRemaining: number;
  capturedAmount: number;
  settledAmount: number;
  refundedAmount: number;
  refundedFeeAmount: number;
  feeBps: number;
  platformFeeAmount: number;
  disputedAmount: number;
  disputeFeeAmount: number;
  status: PaymentStatus;
  version: number;
  createdAt: string;
  updatedAt: string;
}

export class LedgerError extends Error {
  readonly code: string;
  readonly httpStatus: number;

  constructor(message: string, code = 'LEDGER_ERROR', httpStatus = 400) {
    super(message);
    this.name = new.target.name;
    this.code = code;
    this.httpStatus = httpStatus;
  }
}

export class UnbalancedJournalError extends LedgerError {
  constructor(message: string) {
    super(message, 'UNBALANCED_JOURNAL', 422);
  }
}

export class OverdraftError extends LedgerError {
  constructor(message: string) {
    super(message, 'OVERDRAFT_REJECTED', 422);
  }
}

export class VersionConflictError extends LedgerError {
  constructor(message: string) {
    super(message, 'VERSION_CONFLICT', 409);
  }
}

export class CurrencyMismatchError extends LedgerError {
  constructor(message: string) {
    super(message, 'CURRENCY_MISMATCH', 422);
  }
}

export class IdempotencyConflictError extends LedgerError {
  constructor(message: string) {
    super(message, 'IDEMPOTENCY_CONFLICT', 409);
  }
}

export class IdempotencyInFlightError extends LedgerError {
  constructor(message: string) {
    super(message, 'IDEMPOTENCY_IN_FLIGHT', 409);
  }
}

export class InvalidPaymentTransitionError extends LedgerError {
  constructor(message: string) {
    super(message, 'INVALID_PAYMENT_TRANSITION', 422);
  }
}
