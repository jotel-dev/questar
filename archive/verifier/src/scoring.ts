import { createHash } from 'node:crypto';

export interface ScoreResult {
  correctCount: number;
  totalQuestions: number;
  score: number;
  passed: boolean;
}

export interface StoredQuestKey {
  questId: string;
  answerKey: string[];
  salt: string;
  passThreshold: number;
  answerCommitHex: string;
}

/**
 * Encodes an answer key list (e.g. `["A", "C", "B"]`) into canonical CSV UTF-8 bytes.
 */
export function encodeCanonicalAnswers(answers: string[]): Buffer {
  const canonical = answers.map((a) => a.trim().toUpperCase()).join(',');
  return Buffer.from(canonical, 'utf8');
}

/**
 * Computes `sha256(answers || salt)` matching both the Soroban contract and browser Web Crypto.
 */
export function computeAnswerCommit(
  answers: Buffer | string,
  salt: Buffer | string,
): Buffer {
  const answerBytes =
    typeof answers === 'string' ? Buffer.from(answers, 'utf8') : answers;
  const saltBytes =
    typeof salt === 'string' ? Buffer.from(salt, 'utf8') : salt;
  return createHash('sha256').update(answerBytes).update(saltBytes).digest();
}

/**
 * Scores a player's submitted choices against the quest's answer key on a 0..=100 scale.
 */
export function scoreAnswers(
  submitted: string[],
  answerKey: string[],
  passThreshold: number,
): ScoreResult {
  if (answerKey.length === 0) {
    throw new Error('Answer key must contain at least one question.');
  }
  if (submitted.length !== answerKey.length) {
    throw new Error(
      `Expected ${answerKey.length} answers, received ${submitted.length}.`,
    );
  }

  let correctCount = 0;
  for (let i = 0; i < answerKey.length; i += 1) {
    if (submitted[i].trim().toUpperCase() === answerKey[i].trim().toUpperCase()) {
      correctCount += 1;
    }
  }

  const score = Math.round((correctCount / answerKey.length) * 100);
  return {
    correctCount,
    totalQuestions: answerKey.length,
    score,
    passed: score >= passThreshold,
  };
}

/**
 * In-memory answer key registry verifying that each registered key matches
 * the quest's on-chain `answer_commit = sha256(answers || salt)`.
 */
export class QuestKeyStore {
  private readonly entries = new Map<string, StoredQuestKey>();

  register(input: {
    questId: string;
    answerKey: string[];
    salt: string;
    passThreshold: number;
    answerCommitHex?: string;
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

    const record: StoredQuestKey = {
      questId: input.questId,
      answerKey: normalizedKey,
      salt: input.salt,
      passThreshold: input.passThreshold,
      answerCommitHex: computedHex,
    };
    this.entries.set(input.questId, record);
    return record;
  }

  get(questId: string): StoredQuestKey | null {
    return this.entries.get(questId) ?? null;
  }
}
