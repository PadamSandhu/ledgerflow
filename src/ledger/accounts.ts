import { AccountType, BalanceSide, CurrencyMismatchError, LedgerError } from './types';

export const STANDARD_ACCOUNT_CODES = {
  CARD_NETWORK_CLEARING: '1000',
  AUTH_HOLD_RECEIVABLE: '1010',
  CHARGEBACK_ESCROW_RESERVE: '1030',
  FX_CLEARING_ASSET: '1040',
  MERCHANT_PAYABLE: '2000',
  PENDING_AUTH_HOLD: '2010',
  SETTLEMENT_BANK_CLEARING: '2020',
  FX_CLEARING_LIABILITY: '2040',
  PLATFORM_EQUITY: '3000',
  PLATFORM_FEE_REVENUE: '4000',
  DISPUTE_FEE_REVENUE: '4010',
  CHARGEBACK_WRITEOFF_EXPENSE: '5000',
} as const;

export function normalBalanceSide(type: AccountType): BalanceSide {
  return type === 'asset' || type === 'expense' ? 'debit' : 'credit';
}

export function assertValidCurrency(currency: string): string {
  const normalized = currency.trim().toUpperCase();
  if (!/^[A-Z]{3}$/.test(normalized)) {
    throw new CurrencyMismatchError(`Invalid ISO-4217 currency code: ${currency}`);
  }
  return normalized;
}

export function assertSafeMinorAmount(amount: number, label = 'amount'): number {
  if (typeof amount !== 'number' || !Number.isSafeInteger(amount) || amount <= 0) {
    throw new LedgerError(`Invalid positive minor-unit integer for ${label}: ${String(amount)}`, 'INVALID_AMOUNT', 400);
  }
  return amount;
}

export function computeBalanceDelta(normalSide: BalanceSide, lineSide: BalanceSide, amount: number): number {
  return normalSide === lineSide ? amount : -amount;
}
