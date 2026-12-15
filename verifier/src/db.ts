import { randomBytes } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import Database from 'better-sqlite3';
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

interface QuestRow {
  quest_id: string;
  title: string;
  description: string;
  questions_json: string;
  answer_key_json: string;
  salt: string;
  pass_threshold: number;
  answer_commit_hex: string;
}

interface NonceRow {
  nonce: string;
  issued_at: number;
  expires_at: number;
  used: number;
}

/**
 * SQLite-backed persistence for quest answer keys, public questions, and
 * single-use verification nonces.
 */
export class SqliteVerifierStore {
  private readonly db: Database.Database;

  constructor(dbPath: string) {
    if (dbPath !== ':memory:') {
      mkdirSync(dirname(dbPath), { recursive: true });
    }
    this.db = new Database(dbPath);
    if (dbPath !== ':memory:') {
      this.db.pragma('journal_mode = WAL');
    }
    this.migrate();
  }

  private migrate(): void {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS quests (
        quest_id TEXT PRIMARY KEY,
        title TEXT NOT NULL DEFAULT '',
        description TEXT NOT NULL DEFAULT '',
        questions_json TEXT NOT NULL DEFAULT '[]',
        answer_key_json TEXT NOT NULL,
        salt TEXT NOT NULL,
        pass_threshold INTEGER NOT NULL,
        answer_commit_hex TEXT NOT NULL,
        created_at INTEGER NOT NULL
      );

      CREATE TABLE IF NOT EXISTS nonces (
        nonce TEXT PRIMARY KEY,
        issued_at INTEGER NOT NULL,
        expires_at INTEGER NOT NULL,
        used INTEGER NOT NULL DEFAULT 0,
        used_at INTEGER,
        used_by TEXT
      );

      CREATE INDEX IF NOT EXISTS idx_nonces_expires_at ON nonces (expires_at);
    `);
  }

  registerQuest(input: {
    questId: string;
    title?: string;
    description?: string;
    questions?: TriviaQuestion[];
    answerKey: string[];
    salt: string;
    passThreshold: number;
    answerCommitHex?: string;
    nowMs?: number;
  }): StoredQuestKey {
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

    const nowMs = input.nowMs ?? Date.now();
    this.db
      .prepare(
        `INSERT OR REPLACE INTO quests (
          quest_id, title, description, questions_json,
          answer_key_json, salt, pass_threshold, answer_commit_hex, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        input.questId,
        input.title ?? '',
        input.description ?? '',
        JSON.stringify(questions),
        JSON.stringify(normalizedKey),
        input.salt,
        input.passThreshold,
        computedHex,
        nowMs,
      );

    return {
      questId: input.questId,
      answerKey: normalizedKey,
      salt: input.salt,
      passThreshold: input.passThreshold,
      answerCommitHex: computedHex,
    };
  }

  getQuestKey(questId: string): StoredQuestKey | null {
    const row = this.db
      .prepare(
        `SELECT quest_id, answer_key_json, salt, pass_threshold, answer_commit_hex
         FROM quests WHERE quest_id = ?`,
      )
      .get(questId) as
      | Pick<
          QuestRow,
          | 'quest_id'
          | 'answer_key_json'
          | 'salt'
          | 'pass_threshold'
          | 'answer_commit_hex'
        >
      | undefined;

    if (!row) return null;

    return {
      questId: row.quest_id,
      answerKey: JSON.parse(row.answer_key_json) as string[],
      salt: row.salt,
      passThreshold: row.pass_threshold,
      answerCommitHex: row.answer_commit_hex,
    };
  }

  /**
   * Returns ONLY public quest questions — never the answer key or commitment salt.
   */
  getQuestQuestions(questId: string): PublicQuestQuestions | null {
    const row = this.db
      .prepare(
        `SELECT quest_id, title, description, pass_threshold, questions_json
         FROM quests WHERE quest_id = ?`,
      )
      .get(questId) as
      | Pick<
          QuestRow,
          'quest_id' | 'title' | 'description' | 'pass_threshold' | 'questions_json'
        >
      | undefined;

    if (!row) return null;

    return {
      questId: row.quest_id,
      title: row.title,
      description: row.description,
      passThreshold: row.pass_threshold,
      questions: JSON.parse(row.questions_json) as TriviaQuestion[],
    };
  }

  issueNonce(nowMs: number = Date.now()): IssuedNonce {
    const nonce = randomBytes(16).toString('hex');
    const expiresAt = nowMs + NONCE_TTL_MS;

    this.db
      .prepare(
        `INSERT INTO nonces (nonce, issued_at, expires_at, used) VALUES (?, ?, ?, 0)`,
      )
      .run(nonce, nowMs, expiresAt);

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
  checkNonce(nonce: string, nowMs: number = Date.now()): NonceCheckResult {
    const row = this.db
      .prepare(`SELECT nonce, issued_at, expires_at, used FROM nonces WHERE nonce = ?`)
      .get(nonce) as NonceRow | undefined;

    if (!row) return { ok: false, reason: 'unknown' };
    if (row.used !== 0) return { ok: false, reason: 'replayed' };
    if (nowMs > row.expires_at) return { ok: false, reason: 'expired' };
    return { ok: true };
  }

  /**
   * Atomically marks a valid, unexpired nonce as used. Returns `false` if already
   * consumed (including under concurrent requests) or expired.
   */
  consumeNonce(
    nonce: string,
    player: string,
    nowMs: number = Date.now(),
  ): boolean {
    const result = this.db
      .prepare(
        `UPDATE nonces
         SET used = 1, used_at = ?, used_by = ?
         WHERE nonce = ? AND used = 0 AND expires_at >= ?`,
      )
      .run(nowMs, player, nonce, nowMs);
    return result.changes === 1;
  }

  /**
   * Re-keys a server-side draft quest (e.g. `draft_<hex>`) to its confirmed
   * on-chain numeric `quest_id` without exposing the stored answer key or salt.
   */
  bindDraftQuest(draftId: string, questId: string): StoredQuestKey | null {
    const row = this.db
      .prepare(
        `SELECT quest_id, title, description, questions_json, answer_key_json,
                salt, pass_threshold, answer_commit_hex, created_at
         FROM quests WHERE quest_id = ?`,
      )
      .get(draftId) as (QuestRow & { created_at: number }) | undefined;

    if (!row) return null;

    const tx = this.db.transaction(() => {
      this.db
        .prepare(
          `INSERT OR REPLACE INTO quests (
            quest_id, title, description, questions_json,
            answer_key_json, salt, pass_threshold, answer_commit_hex, created_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(
          questId,
          row.title,
          row.description,
          row.questions_json,
          row.answer_key_json,
          row.salt,
          row.pass_threshold,
          row.answer_commit_hex,
          row.created_at,
        );
      if (draftId !== questId) {
        this.db.prepare(`DELETE FROM quests WHERE quest_id = ?`).run(draftId);
      }
    });
    tx();

    return {
      questId,
      answerKey: JSON.parse(row.answer_key_json) as string[],
      salt: row.salt,
      passThreshold: row.pass_threshold,
      answerCommitHex: row.answer_commit_hex,
    };
  }

  close(): void {
    this.db.close();
  }
}
