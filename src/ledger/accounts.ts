import crypto from 'crypto';
import { RawLedgerDatabase } from '../db/client';
import { AccountType, BalanceSide, CurrencyMismatchError, LedgerAccount, LedgerError } from './types';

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

export const STANDARD_CHART_OF_ACCOUNTS: Array<{ code: string; name: string; type: AccountType }> = [
  { code: STANDARD_ACCOUNT_CODES.CARD_NETWORK_CLEARING, name: 'Card Network Clearing', type: 'asset' },
  { code: STANDARD_ACCOUNT_CODES.AUTH_HOLD_RECEIVABLE, name: 'Authorization Hold Receivable', type: 'asset' },
  { code: STANDARD_ACCOUNT_CODES.CHARGEBACK_ESCROW_RESERVE, name: 'Chargeback Escrow Reserve', type: 'asset' },
  { code: STANDARD_ACCOUNT_CODES.FX_CLEARING_ASSET, name: 'FX Clearing Transit Asset', type: 'asset' },
  { code: STANDARD_ACCOUNT_CODES.MERCHANT_PAYABLE, name: 'Merchant Payable', type: 'liability' },
  { code: STANDARD_ACCOUNT_CODES.PENDING_AUTH_HOLD, name: 'Pending Authorization Hold', type: 'liability' },
  { code: STANDARD_ACCOUNT_CODES.SETTLEMENT_BANK_CLEARING, name: 'Settlement Bank Clearing', type: 'liability' },
  { code: STANDARD_ACCOUNT_CODES.FX_CLEARING_LIABILITY, name: 'FX Clearing Transit Liability', type: 'liability' },
  { code: STANDARD_ACCOUNT_CODES.PLATFORM_EQUITY, name: 'Platform Operating Equity', type: 'equity' },
  { code: STANDARD_ACCOUNT_CODES.PLATFORM_FEE_REVENUE, name: 'Platform Fee Revenue', type: 'revenue' },
  { code: STANDARD_ACCOUNT_CODES.DISPUTE_FEE_REVENUE, name: 'Dispute Fee Revenue', type: 'revenue' },
  { code: STANDARD_ACCOUNT_CODES.CHARGEBACK_WRITEOFF_EXPENSE, name: 'Chargeback Write-off Expense', type: 'expense' },
];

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

export function rowToAccount(row: Record<string, unknown>): LedgerAccount {
  return {
    id: String(row.id),
    code: String(row.code),
    name: String(row.name),
    type: row.type as AccountType,
    normalSide: row.normal_side as BalanceSide,
    currency: String(row.currency),
    postedBalance: Number(row.posted_balance),
    pendingBalance: Number(row.pending_balance),
    allowNegative: Boolean(row.allow_negative),
    version: Number(row.version),
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
  };
}

export function createAccount(
  db: RawLedgerDatabase,
  input: { code: string; name: string; type: AccountType; currency: string; allowNegative?: boolean }
): LedgerAccount {
  const currency = assertValidCurrency(input.currency);
  const now = new Date().toISOString();
  const account: LedgerAccount = {
    id: `acct_${crypto.randomUUID()}`,
    code: input.code,
    name: input.name,
    type: input.type,
    normalSide: normalBalanceSide(input.type),
    currency,
    postedBalance: 0,
    pendingBalance: 0,
    allowNegative: Boolean(input.allowNegative),
    version: 1,
    createdAt: now,
    updatedAt: now,
  };
  db.raw.run(
    `INSERT INTO accounts (id, code, name, type, normal_side, currency, posted_balance, pending_balance, allow_negative, version, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, 0, 0, ?, 1, ?, ?)`,
    [account.id, account.code, account.name, account.type, account.normalSide, currency, account.allowNegative ? 1 : 0, now, now]
  );
  return account;
}

export function ensureChartOfAccounts(db: RawLedgerDatabase, currency = 'USD'): Record<string, LedgerAccount> {
  const norm = assertValidCurrency(currency);
  const out: Record<string, LedgerAccount> = {};
  for (const tpl of STANDARD_CHART_OF_ACCOUNTS) {
    const stmt = db.raw.prepare('SELECT * FROM accounts WHERE code = ? AND currency = ?');
    stmt.bind([tpl.code, norm]);
    if (stmt.step()) {
      out[tpl.code] = rowToAccount(stmt.getAsObject());
      stmt.free();
    } else {
      stmt.free();
      out[tpl.code] = createAccount(db, { code: tpl.code, name: tpl.name, type: tpl.type, currency: norm });
    }
  }
  return out;
}
