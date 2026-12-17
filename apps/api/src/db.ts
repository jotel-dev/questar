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

class PostgresDatabase implements Database {
  readonly kind = 'postgres' as const;
  private readonly pool: pg.Pool;

  constructor(connectionString: string) {
    this.pool = new pg.Pool({ connectionString });
  }

  async query<T extends Record<string, unknown> = Record<string, unknown>>(
    sql: string,
    params: unknown[] = [],
  ): Promise<QueryResult<T>> {
    const result = await this.pool.query<T>(sql, params);
    return {
      rows: result.rows,
      rowCount: result.rowCount ?? result.rows.length,
    };
  }

  async exec(sql: string): Promise<void> {
    await this.pool.query(sql);
  }

  async close(): Promise<void> {
    await this.pool.end();
  }
}

export async function createDatabase(config: Pick<ApiConfig, 'databaseUrl' | 'pgliteDataDir'>): Promise<Database> {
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
