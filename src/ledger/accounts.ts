import crypto from 'crypto';
import { and, asc, eq, InferModel } from 'drizzle-orm';
import { LedgerDatabase } from '../db/client';
import { accounts } from '../db/schema';
import {
  AccountType,
  BalanceSide,
  CurrencyMismatchError,
  LedgerAccount,
  LedgerError,
} from './types';

export function mapAccountRow(row: InferModel<typeof accounts>): LedgerAccount {
  return {
    ...row,
    allowNegative: Boolean(row.allowNegative),
  };
}

export interface AccountTemplate {
  code: string;
  name: string;
  type: AccountType;
  allowNegative?: boolean;
}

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

export const STANDARD_CHART_OF_ACCOUNTS: AccountTemplate[] = [
  { code: STANDARD_ACCOUNT_CODES.CARD_NETWORK_CLEARING, name: 'Card Network Clearing', type: 'asset', allowNegative: false },
  { code: STANDARD_ACCOUNT_CODES.AUTH_HOLD_RECEIVABLE, name: 'Authorization Hold Receivable', type: 'asset', allowNegative: false },
  { code: STANDARD_ACCOUNT_CODES.CHARGEBACK_ESCROW_RESERVE, name: 'Chargeback Escrow Reserve', type: 'asset', allowNegative: false },
  { code: STANDARD_ACCOUNT_CODES.FX_CLEARING_ASSET, name: 'FX Clearing Transit Asset', type: 'asset', allowNegative: false },
  { code: STANDARD_ACCOUNT_CODES.MERCHANT_PAYABLE, name: 'Merchant Payable', type: 'liability', allowNegative: false },
  { code: STANDARD_ACCOUNT_CODES.PENDING_AUTH_HOLD, name: 'Pending Authorization Hold', type: 'liability', allowNegative: false },
  { code: STANDARD_ACCOUNT_CODES.SETTLEMENT_BANK_CLEARING, name: 'Settlement Bank Clearing', type: 'liability', allowNegative: false },
  { code: STANDARD_ACCOUNT_CODES.FX_CLEARING_LIABILITY, name: 'FX Clearing Transit Liability', type: 'liability', allowNegative: false },
  { code: STANDARD_ACCOUNT_CODES.PLATFORM_EQUITY, name: 'Platform Operating Equity', type: 'equity', allowNegative: false },
  { code: STANDARD_ACCOUNT_CODES.PLATFORM_FEE_REVENUE, name: 'Platform Fee Revenue', type: 'revenue', allowNegative: false },
  { code: STANDARD_ACCOUNT_CODES.DISPUTE_FEE_REVENUE, name: 'Dispute Fee Revenue', type: 'revenue', allowNegative: false },
  { code: STANDARD_ACCOUNT_CODES.CHARGEBACK_WRITEOFF_EXPENSE, name: 'Chargeback Write-off Expense', type: 'expense', allowNegative: false },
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

export function createAccount(
  ledgerDb: LedgerDatabase,
  input: {
    id?: string;
    code: string;
    name: string;
    type: AccountType;
    currency: string;
    allowNegative?: boolean;
    now?: string;
  }
): LedgerAccount {
  const currency = assertValidCurrency(input.currency);
  const normalSide = normalBalanceSide(input.type);
  const now = input.now ?? new Date().toISOString();
  const id = input.id ?? `acct_${crypto.randomUUID()}`;

  const existing = ledgerDb.db
    .select()
    .from(accounts)
    .where(and(eq(accounts.code, input.code), eq(accounts.currency, currency)))
    .all()[0];

  if (existing) {
    throw new LedgerError(`Account ${input.code} (${currency}) already exists`, 'DUPLICATE_ACCOUNT', 409);
  }

  const record: LedgerAccount = {
    id,
    code: input.code,
    name: input.name,
    type: input.type,
    normalSide,
    currency,
    postedBalance: 0,
    pendingBalance: 0,
    allowNegative: Boolean(input.allowNegative),
    version: 1,
    createdAt: now,
    updatedAt: now,
  };

  ledgerDb.db
    .insert(accounts)
    .values({ ...record, allowNegative: record.allowNegative ? 1 : 0 })
    .run();
  ledgerDb.flush();
  return record;
}

export function getAccountById(ledgerDb: LedgerDatabase, id: string): LedgerAccount {
  const row = ledgerDb.db.select().from(accounts).where(eq(accounts.id, id)).all()[0];
  if (!row) {
    throw new LedgerError(`Account not found: ${id}`, 'ACCOUNT_NOT_FOUND', 404);
  }
  return mapAccountRow(row);
}

export function getAccountByCode(ledgerDb: LedgerDatabase, code: string, currency: string): LedgerAccount {
  const normalizedCurrency = assertValidCurrency(currency);
  const row = ledgerDb.db
    .select()
    .from(accounts)
    .where(and(eq(accounts.code, code), eq(accounts.currency, normalizedCurrency)))
    .all()[0];
  if (!row) {
    throw new LedgerError(`Account ${code} (${normalizedCurrency}) not found`, 'ACCOUNT_NOT_FOUND', 404);
  }
  return mapAccountRow(row);
}

export function listAccounts(ledgerDb: LedgerDatabase, currency?: string): LedgerAccount[] {
  if (currency) {
    const normalizedCurrency = assertValidCurrency(currency);
    return ledgerDb.db
      .select()
      .from(accounts)
      .where(eq(accounts.currency, normalizedCurrency))
      .orderBy(asc(accounts.code))
      .all()
      .map(mapAccountRow);
  }
  return ledgerDb.db
    .select()
    .from(accounts)
    .orderBy(asc(accounts.currency), asc(accounts.code))
    .all()
    .map(mapAccountRow);
}

export function ensureChartOfAccounts(ledgerDb: LedgerDatabase, currency = 'USD'): Record<string, LedgerAccount> {
  const normalizedCurrency = assertValidCurrency(currency);
  const result: Record<string, LedgerAccount> = {};

  ledgerDb.transaction((tx) => {
    const now = new Date().toISOString();
    for (const template of STANDARD_CHART_OF_ACCOUNTS) {
      const existing = tx
        .select()
        .from(accounts)
        .where(and(eq(accounts.code, template.code), eq(accounts.currency, normalizedCurrency)))
        .all()[0];

      if (existing) {
        result[template.code] = mapAccountRow(existing);
      } else {
        const created: LedgerAccount = {
          id: `acct_${normalizedCurrency.toLowerCase()}_${template.code}`,
          code: template.code,
          name: template.name,
          type: template.type,
          normalSide: normalBalanceSide(template.type),
          currency: normalizedCurrency,
          postedBalance: 0,
          pendingBalance: 0,
          allowNegative: Boolean(template.allowNegative),
          version: 1,
          createdAt: now,
          updatedAt: now,
        };
        tx.insert(accounts)
          .values({ ...created, allowNegative: created.allowNegative ? 1 : 0 })
          .run();
        result[template.code] = created;
      }
    }
  });

  return result;
}
