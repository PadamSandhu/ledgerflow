import fs from 'fs';
import path from 'path';
import initSqlJs, { Database as SqlJsRawDatabase, SqlJsStatic } from 'sql.js';
import { drizzle, SQLJsDatabase } from 'drizzle-orm/sql-js';
import * as schema from './schema';

export type LedgerDrizzleDb = SQLJsDatabase<typeof schema>;

export interface LedgerDatabase {
  raw: SqlJsRawDatabase;
  db: LedgerDrizzleDb;
  filePath?: string;
  transaction<T>(fn: (tx: LedgerDrizzleDb) => T): T;
  flush(): void;
  close(): void;
}

const SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS accounts (
  id TEXT PRIMARY KEY NOT NULL,
  code TEXT NOT NULL,
  name TEXT NOT NULL,
  type TEXT NOT NULL CHECK (type IN ('asset', 'liability', 'equity', 'revenue', 'expense')),
  normal_side TEXT NOT NULL CHECK (normal_side IN ('debit', 'credit')),
  currency TEXT NOT NULL,
  posted_balance INTEGER NOT NULL DEFAULT 0,
  pending_balance INTEGER NOT NULL DEFAULT 0,
  allow_negative INTEGER NOT NULL DEFAULT 0,
  version INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS accounts_code_currency_idx ON accounts (code, currency);

CREATE TABLE IF NOT EXISTS journal_entries (
  id TEXT PRIMARY KEY NOT NULL,
  sequence INTEGER NOT NULL,
  reference TEXT NOT NULL,
  description TEXT NOT NULL,
  currency TEXT NOT NULL,
  entry_kind TEXT NOT NULL DEFAULT 'posted' CHECK (entry_kind IN ('posted', 'pending')),
  prev_hash TEXT NOT NULL,
  entry_hash TEXT NOT NULL,
  posted_at TEXT NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS journal_entries_sequence_idx ON journal_entries (sequence);
CREATE INDEX IF NOT EXISTS journal_entries_reference_idx ON journal_entries (reference);

CREATE TABLE IF NOT EXISTS ledger_lines (
  id TEXT PRIMARY KEY NOT NULL,
  journal_entry_id TEXT NOT NULL REFERENCES journal_entries(id),
  account_id TEXT NOT NULL REFERENCES accounts(id),
  side TEXT NOT NULL CHECK (side IN ('debit', 'credit')),
  amount INTEGER NOT NULL CHECK (amount > 0),
  currency TEXT NOT NULL,
  entry_kind TEXT NOT NULL DEFAULT 'posted' CHECK (entry_kind IN ('posted', 'pending')),
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS ledger_lines_entry_idx ON ledger_lines (journal_entry_id);
CREATE INDEX IF NOT EXISTS ledger_lines_account_idx ON ledger_lines (account_id);

CREATE TABLE IF NOT EXISTS payments (
  id TEXT PRIMARY KEY NOT NULL,
  merchant_id TEXT NOT NULL,
  merchant_name TEXT NOT NULL,
  currency TEXT NOT NULL,
  amount INTEGER NOT NULL CHECK (amount > 0),
  authorized_amount INTEGER NOT NULL DEFAULT 0,
  hold_remaining INTEGER NOT NULL DEFAULT 0,
  captured_amount INTEGER NOT NULL DEFAULT 0,
  settled_amount INTEGER NOT NULL DEFAULT 0,
  refunded_amount INTEGER NOT NULL DEFAULT 0,
  refunded_fee_amount INTEGER NOT NULL DEFAULT 0,
  fee_bps INTEGER NOT NULL DEFAULT 250,
  platform_fee_amount INTEGER NOT NULL DEFAULT 0,
  disputed_amount INTEGER NOT NULL DEFAULT 0,
  dispute_fee_amount INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL CHECK (status IN ('created', 'authorized', 'captured', 'settled', 'refunded', 'disputed', 'dispute_won', 'dispute_lost')),
  version INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS payments_merchant_idx ON payments (merchant_id);
CREATE INDEX IF NOT EXISTS payments_status_idx ON payments (status);

CREATE TABLE IF NOT EXISTS idempotency_records (
  key TEXT PRIMARY KEY NOT NULL,
  operation TEXT NOT NULL,
  request_hash TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('in_progress', 'completed')),
  response_status INTEGER,
  response_body TEXT,
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL
);
`;

let sqlJsPromise: Promise<SqlJsStatic> | null = null;

function resolveSqlWasmPath(file: string): string {
  const candidates = [
    path.join(process.cwd(), 'node_modules', 'sql.js', 'dist', file),
    path.join(__dirname, '..', '..', 'node_modules', 'sql.js', 'dist', file),
  ];
  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) {
      return candidate;
    }
  }
  return file;
}

function getSqlJs(): Promise<SqlJsStatic> {
  if (sqlJsPromise) {
    return sqlJsPromise;
  }
  const promise = initSqlJs({
    locateFile: (file: string) => resolveSqlWasmPath(file),
  });
  sqlJsPromise = promise;
  return promise;
}

export async function createLedgerDatabase(options?: {
  filePath?: string;
  initialData?: Uint8Array;
}): Promise<LedgerDatabase> {
  const SQL = await getSqlJs();
  let rawBytes = options?.initialData;

  if (!rawBytes && options?.filePath && fs.existsSync(options.filePath)) {
    rawBytes = fs.readFileSync(options.filePath);
  }

  const raw = rawBytes ? new SQL.Database(rawBytes) : new SQL.Database();
  raw.run('PRAGMA foreign_keys = ON;');
  raw.run(SCHEMA_SQL);

  const db = drizzle(raw, { schema });
  let txDepth = 0;

  const flush = () => {
    if (!options?.filePath) return;
    const dir = path.dirname(options.filePath);
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }
    const exported = raw.export();
    fs.writeFileSync(options.filePath, Buffer.from(exported));
  };

  const transaction = <T>(fn: (tx: LedgerDrizzleDb) => T): T => {
    const isOuter = txDepth === 0;
    const savepoint = `sp_${txDepth}`;
    txDepth += 1;

    raw.run(isOuter ? 'BEGIN IMMEDIATE;' : `SAVEPOINT ${savepoint};`);
    try {
      const result = fn(db);
      raw.run(isOuter ? 'COMMIT;' : `RELEASE SAVEPOINT ${savepoint};`);
      if (isOuter) {
        flush();
      }
      return result;
    } catch (error) {
      raw.run(isOuter ? 'ROLLBACK;' : `ROLLBACK TO SAVEPOINT ${savepoint};`);
      throw error;
    } finally {
      txDepth -= 1;
    }
  };

  return {
    raw,
    db,
    filePath: options?.filePath,
    transaction,
    flush,
    close: () => {
      flush();
      raw.close();
    },
  };
}

let defaultDbPromise: Promise<LedgerDatabase> | null = null;

export function getDefaultLedgerDatabase(): Promise<LedgerDatabase> {
  if (!defaultDbPromise) {
    const configuredPath = process.env.LEDGERFLOW_DB_PATH || undefined;
    defaultDbPromise = createLedgerDatabase({ filePath: configuredPath });
  }
  return defaultDbPromise;
}

export function resetDefaultLedgerDatabaseForTests(): void {
  defaultDbPromise = null;
}
