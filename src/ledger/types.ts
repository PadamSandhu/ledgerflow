export type AccountType = 'asset' | 'liability' | 'equity' | 'revenue' | 'expense';
export type BalanceSide = 'debit' | 'credit';
export type EntryKind = 'posted' | 'pending';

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
