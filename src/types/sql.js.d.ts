declare module 'sql.js' {
  export interface BindParams {
    [key: string]: unknown;
  }

  export interface Statement {
    bind(values?: BindParams | unknown[]): boolean;
    step(): boolean;
    get(params?: BindParams | unknown[]): unknown[];
    getAsObject(params?: BindParams | unknown[]): Record<string, unknown>;
    run(values?: BindParams | unknown[]): void;
    free(): boolean;
  }

  export interface Database {
    run(sql: string, params?: BindParams | unknown[]): Database;
    exec(sql: string, params?: BindParams | unknown[]): Array<{ columns: string[]; values: unknown[][] }>;
    prepare(sql: string, params?: BindParams | unknown[]): Statement;
    export(): Uint8Array;
    close(): void;
  }

  export interface SqlJsStatic {
    Database: new (data?: ArrayLike<number> | Buffer | null) => Database;
  }

  export interface InitSqlJsOptions {
    locateFile?: (file: string, prefix?: string) => string;
  }

  export default function initSqlJs(options?: InitSqlJsOptions): Promise<SqlJsStatic>;
}
