import { index, integer, sqliteTable, text, uniqueIndex } from 'drizzle-orm/sqlite-core';

export const accounts = sqliteTable(
  'accounts',
  {
    id: text('id').primaryKey(),
    code: text('code').notNull(),
    name: text('name').notNull(),
    type: text('type', { enum: ['asset', 'liability', 'equity', 'revenue', 'expense'] }).notNull(),
    normalSide: text('normal_side', { enum: ['debit', 'credit'] }).notNull(),
    currency: text('currency').notNull(),
    postedBalance: integer('posted_balance').notNull().default(0),
    pendingBalance: integer('pending_balance').notNull().default(0),
    allowNegative: integer('allow_negative').notNull().default(0),
    version: integer('version').notNull().default(1),
    createdAt: text('created_at').notNull(),
    updatedAt: text('updated_at').notNull(),
  },
  (table) => ({
    codeCurrencyIdx: uniqueIndex('accounts_code_currency_idx').on(table.code, table.currency),
  })
);

export const journalEntries = sqliteTable(
  'journal_entries',
  {
    id: text('id').primaryKey(),
    sequence: integer('sequence').notNull(),
    reference: text('reference').notNull(),
    description: text('description').notNull(),
    currency: text('currency').notNull(),
    entryKind: text('entry_kind', { enum: ['posted', 'pending'] }).notNull().default('posted'),
    prevHash: text('prev_hash').notNull(),
    entryHash: text('entry_hash').notNull(),
    postedAt: text('posted_at').notNull(),
  },
  (table) => ({
    sequenceIdx: uniqueIndex('journal_entries_sequence_idx').on(table.sequence),
    referenceIdx: index('journal_entries_reference_idx').on(table.reference),
  })
);

export const ledgerLines = sqliteTable(
  'ledger_lines',
  {
    id: text('id').primaryKey(),
    journalEntryId: text('journal_entry_id')
      .notNull()
      .references(() => journalEntries.id),
    accountId: text('account_id')
      .notNull()
      .references(() => accounts.id),
    side: text('side', { enum: ['debit', 'credit'] }).notNull(),
    amount: integer('amount').notNull(),
    currency: text('currency').notNull(),
    entryKind: text('entry_kind', { enum: ['posted', 'pending'] }).notNull().default('posted'),
    createdAt: text('created_at').notNull(),
  },
  (table) => ({
    entryIdx: index('ledger_lines_entry_idx').on(table.journalEntryId),
    accountIdx: index('ledger_lines_account_idx').on(table.accountId),
  })
);

export const payments = sqliteTable(
  'payments',
  {
    id: text('id').primaryKey(),
    merchantId: text('merchant_id').notNull(),
    merchantName: text('merchant_name').notNull(),
    currency: text('currency').notNull(),
    amount: integer('amount').notNull(),
    authorizedAmount: integer('authorized_amount').notNull().default(0),
    holdRemaining: integer('hold_remaining').notNull().default(0),
    capturedAmount: integer('captured_amount').notNull().default(0),
    settledAmount: integer('settled_amount').notNull().default(0),
    refundedAmount: integer('refunded_amount').notNull().default(0),
    refundedFeeAmount: integer('refunded_fee_amount').notNull().default(0),
    feeBps: integer('fee_bps').notNull().default(250),
    platformFeeAmount: integer('platform_fee_amount').notNull().default(0),
    disputedAmount: integer('disputed_amount').notNull().default(0),
    disputeFeeAmount: integer('dispute_fee_amount').notNull().default(0),
    status: text('status', {
      enum: ['created', 'authorized', 'captured', 'settled', 'refunded', 'disputed', 'dispute_won', 'dispute_lost'],
    }).notNull(),
    version: integer('version').notNull().default(1),
    createdAt: text('created_at').notNull(),
    updatedAt: text('updated_at').notNull(),
  },
  (table) => ({
    merchantIdx: index('payments_merchant_idx').on(table.merchantId),
    statusIdx: index('payments_status_idx').on(table.status),
  })
);

export const idempotencyRecords = sqliteTable('idempotency_records', {
  key: text('key').primaryKey(),
  operation: text('operation').notNull(),
  requestHash: text('request_hash').notNull(),
  status: text('status', { enum: ['in_progress', 'completed'] }).notNull(),
  responseStatus: integer('response_status'),
  responseBody: text('response_body'),
  createdAt: text('created_at').notNull(),
  expiresAt: text('expires_at').notNull(),
});
