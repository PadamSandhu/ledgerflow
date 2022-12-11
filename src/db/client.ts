import fs from 'fs';
import path from 'path';
import initSqlJs, { Database as SqlJsRawDatabase, SqlJsStatic } from 'sql.js';

export interface RawLedgerDatabase {
  raw: SqlJsRawDatabase;
  filePath?: string;
  transaction<T>(fn: () => T): T;
  flush(): void;
  close(): void;
}

const CORE_DDL = `
CREATE TABLE IF NOT EXISTS accounts (
  id TEXT PRIMARY KEY NOT NULL,
  code TEXT NOT NULL,
  name TEXT NOT NULL,
  type TEXT NOT NULL,
  normal_side TEXT NOT NULL,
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
  entry_kind TEXT NOT NULL DEFAULT 'posted',
  prev_hash TEXT NOT NULL,
  entry_hash TEXT NOT NULL,
  posted_at TEXT NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS journal_entries_sequence_idx ON journal_entries (sequence);

CREATE TABLE IF NOT EXISTS ledger_lines (
  id TEXT PRIMARY KEY NOT NULL,
  journal_entry_id TEXT NOT NULL,
  account_id TEXT NOT NULL,
  side TEXT NOT NULL,
  amount INTEGER NOT NULL,
  currency TEXT NOT NULL,
  entry_kind TEXT NOT NULL DEFAULT 'posted',
  created_at TEXT NOT NULL
);
`;

let sqlPromise: Promise<SqlJsStatic> | null = null;

function getSqlJs(): Promise<SqlJsStatic> {
  if (!sqlPromise) {
    sqlPromise = initSqlJs({
      locateFile: (file: string) => path.join(process.cwd(), 'node_modules', 'sql.js', 'dist', file),
    });
  }
  return sqlPromise;
}

export async function createRawLedgerDatabase(filePath?: string): Promise<RawLedgerDatabase> {
  const SQL = await getSqlJs();
  const data = filePath && fs.existsSync(filePath) ? fs.readFileSync(filePath) : undefined;
  const raw = data ? new SQL.Database(data) : new SQL.Database();
  raw.run(CORE_DDL);

  const flush = () => {
    if (!filePath) return;
    fs.writeFileSync(filePath, Buffer.from(raw.export()));
  };

  return {
    raw,
    filePath,
    transaction<T>(fn: () => T): T {
      raw.run('BEGIN IMMEDIATE;');
      try {
        const res = fn();
        raw.run('COMMIT;');
        flush();
        return res;
      } catch (err) {
        raw.run('ROLLBACK;');
        throw err;
      }
    },
    flush,
    close() {
      flush();
      raw.close();
    },
  };
}
