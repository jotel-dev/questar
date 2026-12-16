import { randomBytes } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createClient, type Client } from '@libsql/client';
import { NONCE_TTL_MS } from './auth.js';
import {
  computeAnswerCommit,
  encodeCanonicalAnswers,
  type StoredQuestKey,
} from './scoring.js';

export interface TriviaQuestion {
  id: string;
  prompt: string;
  options: [string, string, string, string];
}

export interface PublicQuestQuestions {
  questId: string;
  title: string;
  description: string;
  passThreshold: number;
  questions: TriviaQuestion[];
}

export interface IssuedNonce {
  nonce: string;
  issuedAt: number;
  expiresAt: number;
  ttlSeconds: number;
}

export type NonceCheckResult =
  | { ok: true }
  | { ok: false; reason: 'unknown' | 'replayed' | 'expired' };

export interface LibsqlStoreConfig {
  url: string;
  authToken?: string;
}

export const DEFAULT_LOCAL_DB_URL = 'file:./data/questar-verifier.db';

/**
 * Normalizes a Turso remote URL (`libsql://...` / `https://...`), `:memory:`,
 * or local `file:` URL (or filesystem path) and returns any local path whose
 * parent directory must exist before opening.
 */
export function normalizeLibsqlUrl(rawUrl: string): {
  url: string;
  localFilePath: string | null;
} {
  const trimmed = rawUrl.trim();
  if (!trimmed || trimmed === ':memory:') {
    return { url: ':memory:', localFilePath: null };
  }
  if (/^(libsql|https?|wss?):\/\//i.test(trimmed)) {
    return { url: trimmed, localFilePath: null };
  }
  if (trimmed.startsWith('file:///')) {
    const localFilePath = fileURLToPath(trimmed);
    return { url: trimmed, localFilePath };
  }
  if (trimmed.startsWith('file:')) {
    const rawPath = trimmed.slice('file:'.length);
    const localFilePath = resolve(rawPath);
    return {
      url: `file:${rawPath.replace(/\\/g, '/')}`,
      localFilePath,
    };
  }
  const localFilePath = resolve(trimmed);
  return {
    url: `file:${localFilePath.replace(/\\/g, '/')}`,
    localFilePath,
  };
}

/**
 * Reads libSQL / Turso connection settings strictly from environment variables.
 * Falls back to a local `file:./data/questar-verifier.db` URL for offline dev/tests.
 */
export function loadDbConfigFromEnv(
  env: NodeJS.ProcessEnv = process.env,
): LibsqlStoreConfig {
  const url = (env.TURSO_DATABASE_URL || DEFAULT_LOCAL_DB_URL).trim();
  const authToken = (env.TURSO_AUTH_TOKEN || '').trim() || undefined;
  return { url, authToken };
}

/**
 * Async libSQL / Turso persistence store for quest answer keys, public
 * questions, drafts, and single-use verification nonces.
 */
export class LibsqlVerifierStore {
  private readonly client: Client;
  private readyPromise: Promise<void> | null = null;

  constructor(config: LibsqlStoreConfig | string) {
    const resolvedConfig: LibsqlStoreConfig =
      typeof config === 'string' ? { url: config } : config;
    const { url, localFilePath } = normalizeLibsqlUrl(resolvedConfig.url);

    if (localFilePath) {
      mkdirSync(dirname(localFilePath), { recursive: true });
    }

    this.client = createClient({
      url,
      ...(resolvedConfig.authToken
        ? { authToken: resolvedConfig.authToken }
        : {}),
    });
  }

  private ensureReady(): Promise<void> {
    if (!this.readyPromise) {
      this.readyPromise = this.migrate().catch((err) => {
        this.readyPromise = null;
        throw err;
      });
    }
    return this.readyPromise;
  }

  private async migrate(): Promise<void> {
    await this.client.batch(
      [
        `CREATE TABLE IF NOT EXISTS quests (
          quest_id TEXT PRIMARY KEY,
          title TEXT NOT NULL DEFAULT '',
          description TEXT NOT NULL DEFAULT '',
          questions_json TEXT NOT NULL DEFAULT '[]',
          answer_key_json TEXT NOT NULL,
          salt TEXT NOT NULL,
          pass_threshold INTEGER NOT NULL,
          answer_commit_hex TEXT NOT NULL,
          created_at INTEGER NOT NULL
        )`,
        `CREATE TABLE IF NOT EXISTS nonces (
          nonce TEXT PRIMARY KEY,
          issued_at INTEGER NOT NULL,
          expires_at INTEGER NOT NULL,
          used INTEGER NOT NULL DEFAULT 0,
          used_at INTEGER,
          used_by TEXT
        )`,
        `CREATE INDEX IF NOT EXISTS idx_nonces_expires_at ON nonces (expires_at)`,
      ],
      'write',
    );
  }

  async registerQuest(input: {
    questId: string;
    title?: string;
    description?: string;
    questions?: TriviaQuestion[];
    answerKey: string[];
    salt: string;
    passThreshold: number;
    answerCommitHex?: string;
    nowMs?: number;
  }): Promise<StoredQuestKey> {
    if (input.answerKey.length === 0) {
      throw new Error('answerKey cannot be empty');
    }

    const normalizedKey = input.answerKey.map((a) => a.trim().toUpperCase());
    const computedHex = computeAnswerCommit(
      encodeCanonicalAnswers(normalizedKey),
      input.salt,
    ).toString('hex');

    if (
      input.answerCommitHex &&
      input.answerCommitHex.trim().toLowerCase() !== computedHex
    ) {
      throw new Error(
        'Answer key and salt do not match the provided answerCommitHex.',
      );
    }

    const questions = input.questions ?? [];
    if (questions.length > 0 && questions.length !== normalizedKey.length) {
      throw new Error(
        `questions length (${questions.length}) must match answerKey length (${normalizedKey.length}).`,
      );
    }

    await this.ensureReady();
    const nowMs = input.nowMs ?? Date.now();
    await this.client.execute({
      sql: `INSERT OR REPLACE INTO quests (
        quest_id, title, description, questions_json,
        answer_key_json, salt, pass_threshold, answer_commit_hex, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      args: [
        input.questId,
        input.title ?? '',
        input.description ?? '',
        JSON.stringify(questions),
        JSON.stringify(normalizedKey),
        input.salt,
        input.passThreshold,
        computedHex,
        nowMs,
      ],
    });

    return {
      questId: input.questId,
      answerKey: normalizedKey,
      salt: input.salt,
      passThreshold: input.passThreshold,
      answerCommitHex: computedHex,
    };
  }

  async getQuestKey(questId: string): Promise<StoredQuestKey | null> {
    await this.ensureReady();
    const res = await this.client.execute({
      sql: `SELECT quest_id, answer_key_json, salt, pass_threshold, answer_commit_hex
            FROM quests WHERE quest_id = ?`,
      args: [questId],
    });

    const row = res.rows[0];
    if (!row) return null;

    return {
      questId: String(row.quest_id),
      answerKey: JSON.parse(String(row.answer_key_json)) as string[],
      salt: String(row.salt),
      passThreshold: Number(row.pass_threshold),
      answerCommitHex: String(row.answer_commit_hex),
    };
  }

  /**
   * Returns ONLY public quest questions — never the answer key or commitment salt.
   */
  async getQuestQuestions(
    questId: string,
  ): Promise<PublicQuestQuestions | null> {
    await this.ensureReady();
    const res = await this.client.execute({
      sql: `SELECT quest_id, title, description, pass_threshold, questions_json
            FROM quests WHERE quest_id = ?`,
      args: [questId],
    });

    const row = res.rows[0];
    if (!row) return null;

    return {
      questId: String(row.quest_id),
      title: String(row.title),
      description: String(row.description),
      passThreshold: Number(row.pass_threshold),
      questions: JSON.parse(String(row.questions_json)) as TriviaQuestion[],
    };
  }

  async issueNonce(nowMs: number = Date.now()): Promise<IssuedNonce> {
    await this.ensureReady();
    const nonce = randomBytes(16).toString('hex');
    const expiresAt = nowMs + NONCE_TTL_MS;

    await this.client.execute({
      sql: `INSERT INTO nonces (nonce, issued_at, expires_at, used) VALUES (?, ?, ?, 0)`,
      args: [nonce, nowMs, expiresAt],
    });

    return {
      nonce,
      issuedAt: nowMs,
      expiresAt,
      ttlSeconds: Math.floor(NONCE_TTL_MS / 1000),
    };
  }

  /**
   * Checks whether `nonce` exists, is unused, and has not expired (does not consume it).
   */
  async checkNonce(
    nonce: string,
    nowMs: number = Date.now(),
  ): Promise<NonceCheckResult> {
    await this.ensureReady();
    const res = await this.client.execute({
      sql: `SELECT nonce, issued_at, expires_at, used FROM nonces WHERE nonce = ?`,
      args: [nonce],
    });

    const row = res.rows[0];
    if (!row) return { ok: false, reason: 'unknown' };
    if (Number(row.used) !== 0) return { ok: false, reason: 'replayed' };
    if (nowMs > Number(row.expires_at)) return { ok: false, reason: 'expired' };
    return { ok: true };
  }

  /**
   * Atomically marks a valid, unexpired nonce as used in a single conditional UPDATE.
   * Returns `false` if already consumed (including under concurrent requests) or expired.
   */
  async consumeNonce(
    nonce: string,
    player: string,
    nowMs: number = Date.now(),
  ): Promise<boolean> {
    await this.ensureReady();
    const res = await this.client.execute({
      sql: `UPDATE nonces
            SET used = 1, used_at = ?, used_by = ?
            WHERE nonce = ? AND used = 0 AND expires_at >= ?`,
      args: [nowMs, player, nonce, nowMs],
    });
    return res.rowsAffected === 1;
  }

  /**
   * Atomically re-keys a server-side draft quest (`draft_<hex>`) to its confirmed
   * on-chain numeric `quest_id` without exposing the stored answer key or salt.
   */
  async bindDraftQuest(
    draftId: string,
    questId: string,
  ): Promise<StoredQuestKey | null> {
    await this.ensureReady();
    const res = await this.client.execute({
      sql: `SELECT quest_id, title, description, questions_json, answer_key_json,
                   salt, pass_threshold, answer_commit_hex, created_at
            FROM quests WHERE quest_id = ?`,
      args: [draftId],
    });

    const row = res.rows[0];
    if (!row) return null;

    const stmts = [
      {
        sql: `INSERT OR REPLACE INTO quests (
          quest_id, title, description, questions_json,
          answer_key_json, salt, pass_threshold, answer_commit_hex, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        args: [
          questId,
          String(row.title),
          String(row.description),
          String(row.questions_json),
          String(row.answer_key_json),
          String(row.salt),
          Number(row.pass_threshold),
          String(row.answer_commit_hex),
          Number(row.created_at),
        ],
      },
      ...(draftId !== questId
        ? [{ sql: `DELETE FROM quests WHERE quest_id = ?`, args: [draftId] }]
        : []),
    ];

    await this.client.batch(stmts, 'write');

    return {
      questId,
      answerKey: JSON.parse(String(row.answer_key_json)) as string[],
      salt: String(row.salt),
      passThreshold: Number(row.pass_threshold),
      answerCommitHex: String(row.answer_commit_hex),
    };
  }

  close(): void {
    this.client.close();
  }
}
