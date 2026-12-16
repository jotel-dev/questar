import { randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { LibsqlVerifierStore, TriviaQuestion } from './db.js';

export interface DemoQuestSeedFile {
  title: string;
  description: string;
  passThreshold: number;
  questions: TriviaQuestion[];
  answerKey: string[];
}

export interface SeededDemoQuestInfo {
  questId: string;
  title: string;
  description: string;
  passThreshold: number;
  questionCount: number;
  answerCommitHex: string;
  alreadyExisted: boolean;
}

const currentDir = dirname(fileURLToPath(import.meta.url));
export const DEFAULT_DEMO_SEED_PATH = resolve(
  currentDir,
  '../data/demo-quest.seed.json',
);

export function loadDemoQuestSeed(
  seedPath: string = DEFAULT_DEMO_SEED_PATH,
): DemoQuestSeedFile {
  const raw = readFileSync(seedPath, 'utf8');
  const parsed = JSON.parse(raw) as DemoQuestSeedFile;
  if (
    !parsed.title ||
    !Array.isArray(parsed.questions) ||
    !Array.isArray(parsed.answerKey) ||
    parsed.questions.length !== parsed.answerKey.length ||
    parsed.questions.length === 0
  ) {
    throw new Error(`Invalid demo quest seed file at ${seedPath}`);
  }
  return parsed;
}

/**
 * Seeds the 10-question Stellar demo quest into libSQL / Turso from the repo
 * seed file, generating a fresh random salt at runtime (stored ONLY in the
 * database, never committed or returned in API responses).
 *
 * If `questId` is already present in the database, preserves the existing salt
 * and commitment without overwriting.
 */
export async function seedDemoQuest(
  store: LibsqlVerifierStore,
  questId: string,
  seedPath: string = DEFAULT_DEMO_SEED_PATH,
): Promise<SeededDemoQuestInfo> {
  const seed = loadDemoQuestSeed(seedPath);
  const existing = await store.getQuestKey(questId);
  if (existing) {
    const publicInfo = await store.getQuestQuestions(questId);
    return {
      questId,
      title: publicInfo?.title || seed.title,
      description: publicInfo?.description || seed.description,
      passThreshold: existing.passThreshold,
      questionCount: existing.answerKey.length,
      answerCommitHex: existing.answerCommitHex,
      alreadyExisted: true,
    };
  }

  const runtimeSalt = randomBytes(16).toString('hex');
  const stored = await store.registerQuest({
    questId,
    title: seed.title,
    description: seed.description,
    questions: seed.questions,
    answerKey: seed.answerKey,
    salt: runtimeSalt,
    passThreshold: seed.passThreshold,
  });

  return {
    questId,
    title: seed.title,
    description: seed.description,
    passThreshold: stored.passThreshold,
    questionCount: stored.answerKey.length,
    answerCommitHex: stored.answerCommitHex,
    alreadyExisted: false,
  };
}
