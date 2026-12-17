import { mkdirSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';
import pg from 'pg';
import type { ApiConfig } from './config.js';

export interface QueryResult<T extends Record<string, unknown> = Record<string, unknown>> {
  rows: T[];
  rowCount: number;
}

export interface Database {
  readonly kind: 'pglite' | 'postgres';
  query<T extends Record<string, unknown> = Record<string, unknown>>(
    sql: string,
    params?: unknown[],
  ): Promise<QueryResult<T>>;
  exec(sql: string): Promise<void>;
  close(): Promise<void>;
}

const TRANSIENT_PG_CODES = new Set([
  '08000', // connection_exception
  '08001', // sqlclient_unable_to_establish_sqlconnection
  '08003', // connection_does_not_exist
  '08004', // sqlserver_rejected_establishment_of_sqlconnection
  '08006', // connection_failure
  '57P01', // admin_shutdown (e.g. Neon compute suspend)
  '57P02', // crash_shutdown
  '57P03', // cannot_connect_now (e.g. Neon compute waking up)
  'ECONNRESET',
  'ETIMEDOUT',
  'EPIPE',
  'ECONNREFUSED',
  'ENETUNREACH',
]);

const TRANSIENT_PG_PATTERNS = [
  /connection terminated unexpectedly/i,
  /client has encountered a connection error/i,
  /terminating connection due to administrator command/i,
  /the database system is starting up/i,
  /socket hang up/i,
  /timeout exceeded when trying to connect/i,
];

const MANAGED_SSL_HOST_SUFFIXES = ['.neon.tech', '.render.com', '.supabase.co', '.railway.app'];

/**
 * Builds a `pg.PoolConfig` tuned for free-tier hosted Postgres (especially Neon):
 * - Enables TLS automatically for `sslmode=require|verify-ca|verify-full|prefer` and managed hosts like `.neon.tech`
 * - Keeps pool size small (`max: 5`, `min: 0`) so Neon can scale to zero cleanly
 * - Sets `connectionTimeoutMillis: 15000` to survive Neon cold-start wake-up latency
 */
export function buildPostgresPoolConfig(
  connectionString: string,
  env: NodeJS.ProcessEnv = process.env,
): pg.PoolConfig {
  let ssl: pg.PoolConfig['ssl'];
  try {
    const parsed = new URL(connectionString);
    const sslMode = parsed.searchParams.get('sslmode')?.toLowerCase() ?? '';
    const hostname = parsed.hostname.toLowerCase();
    const isManagedHost = MANAGED_SSL_HOST_SUFFIXES.some((suffix) => hostname.endsWith(suffix));
    const rejectUnauthorized = env.PGSSL_REJECT_UNAUTHORIZED === 'false' ? false : true;

    if (sslMode === 'disable') {
      ssl = false;
    } else if (sslMode === 'no-verify') {
      ssl = { rejectUnauthorized: false };
    } else if (
      sslMode === 'require' ||
      sslMode === 'verify-ca' ||
      sslMode === 'verify-full' ||
      sslMode === 'prefer' ||
      isManagedHost
    ) {
      ssl = { rejectUnauthorized };
    }
  } catch {
    // If connectionString is not a standard URL, let pg parse it directly.
  }

  return {
    connectionString,
    ssl,
    max: 5,
    min: 0,
    idleTimeoutMillis: 20_000,
    connectionTimeoutMillis: 15_000,
    allowExitOnIdle: true,
    keepAlive: true,
    keepAliveInitialDelayMillis: 10_000,
  };
}

/**
 * Detects connection-drop and compute-wake errors typical of serverless Postgres (such as Neon scale-to-zero).
 */
export function isTransientPgError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const e = err as { code?: unknown; message?: unknown };
  if (typeof e.code === 'string' && TRANSIENT_PG_CODES.has(e.code)) {
    return true;
  }
  if (typeof e.message === 'string') {
    return TRANSIENT_PG_PATTERNS.some((pattern) => pattern.test(e.message as string));
  }
  return false;
}

function waitMs(ms: number): Promise<void> {
  return new Promise((resolveWait) => setTimeout(resolveWait, ms));
}

class PgliteDatabase implements Database {
  readonly kind = 'pglite' as const;
  private readonly client: PGlite;

  constructor(dataDir: string) {
    if (dataDir === ':memory:') {
      this.client = new PGlite();
    } else {
      mkdirSync(dataDir, { recursive: true });
      this.client = new PGlite(dataDir);
    }
  }

  async query<T extends Record<string, unknown> = Record<string, unknown>>(
    sql: string,
    params: unknown[] = [],
  ): Promise<QueryResult<T>> {
    const result = await this.client.query<T>(sql, params);
    const affected =
      typeof result.affectedRows === 'number' ? result.affectedRows : result.rows.length;
    return {
      rows: result.rows,
      rowCount: affected,
    };
  }

  async exec(sql: string): Promise<void> {
    await this.client.exec(sql);
  }

  async close(): Promise<void> {
    await this.client.close();
  }
}

export interface PostgresPoolLike {
  query<T extends Record<string, unknown> = Record<string, unknown>>(
    sql: string,
    params?: unknown[],
  ): Promise<{ rows: T[]; rowCount: number | null }>;
  end(): Promise<void>;
  on(event: 'error', listener: (err: Error) => void): unknown;
}

export class PostgresDatabase implements Database {
  readonly kind = 'postgres' as const;
  private readonly pool: PostgresPoolLike;
  private readonly retryDelaysMs: readonly number[];

  constructor(
    connectionStringOrPool: string | PostgresPoolLike,
    options: { retryDelaysMs?: readonly number[]; onPoolError?: (err: Error) => void } = {},
  ) {
    this.retryDelaysMs = options.retryDelaysMs ?? [250, 750];
    if (typeof connectionStringOrPool === 'string') {
      this.pool = new pg.Pool(buildPostgresPoolConfig(connectionStringOrPool));
    } else {
      this.pool = connectionStringOrPool;
    }

    // Prevent unhandled pool 'error' crashes when Neon suspends an idle compute and closes sockets.
    this.pool.on('error', (err: Error) => {
      if (options.onPoolError) {
        options.onPoolError(err);
      } else {
        console.warn('[questar-api:db] Idle Postgres client error (will reconnect on next query):', err.message);
      }
    });
  }

  private async runWithReconnectRetry<R>(op: () => Promise<R>): Promise<R> {
    let lastError: unknown;
    const maxAttempts = this.retryDelaysMs.length + 1;

    for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
      try {
        return await op();
      } catch (err) {
        lastError = err;
        const canRetry = attempt < this.retryDelaysMs.length && isTransientPgError(err);
        if (!canRetry) {
          throw err;
        }
        await waitMs(this.retryDelaysMs[attempt]!);
      }
    }

    throw lastError;
  }

  async query<T extends Record<string, unknown> = Record<string, unknown>>(
    sql: string,
    params: unknown[] = [],
  ): Promise<QueryResult<T>> {
    const result = await this.runWithReconnectRetry(() => this.pool.query<T>(sql, params));
    return {
      rows: result.rows,
      rowCount: result.rowCount ?? result.rows.length,
    };
  }

  async exec(sql: string): Promise<void> {
    await this.runWithReconnectRetry(() => this.pool.query(sql));
  }

  async close(): Promise<void> {
    await this.pool.end();
  }
}

export async function createDatabase(
  config: Pick<ApiConfig, 'databaseUrl' | 'pgliteDataDir'>,
): Promise<Database> {
  const db: Database = config.databaseUrl
    ? new PostgresDatabase(config.databaseUrl)
    : new PgliteDatabase(config.pgliteDataDir);
  await initSchema(db);
  return db;
}

export async function initSchema(db: Database): Promise<void> {
  await db.exec(`
    CREATE TABLE IF NOT EXISTS auth_challenges (
      nonce TEXT PRIMARY KEY,
      address TEXT NOT NULL,
      message TEXT NOT NULL,
      issued_at BIGINT NOT NULL,
      expires_at BIGINT NOT NULL,
      consumed_at BIGINT
    );

    CREATE INDEX IF NOT EXISTS idx_auth_challenges_expires
      ON auth_challenges (expires_at);

    CREATE TABLE IF NOT EXISTS round_sessions (
      round_id TEXT PRIMARY KEY,
      player TEXT NOT NULL,
      token TEXT NOT NULL,
      category TEXT NOT NULL,
      stake_stroops TEXT NOT NULL,
      max_payout_stroops TEXT NOT NULL,
      round_created_at BIGINT NOT NULL,
      status TEXT NOT NULL,
      questions_json TEXT NOT NULL,
      answers_json TEXT NOT NULL,
      salt_hex TEXT NOT NULL,
      canonical_json TEXT NOT NULL,
      commitment_hash TEXT NOT NULL,
      commit_tx_hash TEXT,
      commit_confirmed_at BIGINT,
      submission_deadline BIGINT,
      player_answers_json TEXT,
      score INTEGER,
      payout_stroops TEXT,
      timed_out_unsubmitted BOOLEAN NOT NULL DEFAULT FALSE,
      submitted_at BIGINT,
      resolve_tx_hash TEXT,
      resolve_confirmed_at BIGINT,
      created_at BIGINT NOT NULL,
      updated_at BIGINT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_round_sessions_player
      ON round_sessions (player, created_at DESC);

    CREATE INDEX IF NOT EXISTS idx_round_sessions_served_deadline
      ON round_sessions (status, submission_deadline);

    CREATE TABLE IF NOT EXISTS settlement_jobs (
      round_id TEXT PRIMARY KEY,
      score INTEGER NOT NULL,
      status TEXT NOT NULL,
      attempts INTEGER NOT NULL DEFAULT 0,
      next_retry_at BIGINT NOT NULL,
      last_error TEXT,
      tx_hash TEXT,
      created_at BIGINT NOT NULL,
      updated_at BIGINT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_settlement_jobs_due
      ON settlement_jobs (status, next_retry_at);

    CREATE TABLE IF NOT EXISTS daily_scores (
      date_utc TEXT NOT NULL,
      player TEXT NOT NULL,
      round_id TEXT NOT NULL,
      score INTEGER NOT NULL,
      payout_stroops TEXT NOT NULL,
      submitted_at BIGINT NOT NULL,
      PRIMARY KEY (date_utc, player)
    );

    CREATE TABLE IF NOT EXISTS practice_sessions (
      session_id TEXT PRIMARY KEY,
      category TEXT NOT NULL,
      questions_json TEXT NOT NULL,
      answers_json TEXT NOT NULL,
      created_at BIGINT NOT NULL,
      completed_at BIGINT
    );
  `);
}
