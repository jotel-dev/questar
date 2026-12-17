import { createHash, randomBytes, randomInt } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { QUESTIONS_PER_ROUND } from './config.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const dataDir = resolve(__dirname, '..', 'data');

export const CATEGORIES = [
  'Mathematics',
  'Geography',
  'History',
  'General Knowledge',
] as const;

export type Category = (typeof CATEGORIES)[number];
export type RoundCategory = Category | 'daily';

export interface StoredQuestion {
  id: string;
  category: Category;
  prompt: string;
  options: [string, string, string, string];
  answerIndex: number;
}

export interface PublicQuestion {
  id: string;
  prompt: string;
  options: [string, string, string, string];
}

export interface QuestionBank {
  readonly source: 'private' | 'sample';
  readonly filePath: string;
  readonly questions: readonly StoredQuestion[];
}

export interface CanonicalCommitmentInput {
  roundId: string;
  questions: readonly PublicQuestion[];
  answers: readonly number[];
  saltHex: string;
}

export interface BuiltCommitment {
  questions: PublicQuestion[];
  answers: number[];
  saltHex: string;
  canonicalJson: string;
  commitmentHash: string;
}

export function isValidCategory(value: unknown): value is Category {
  return typeof value === 'string' && (CATEGORIES as readonly string[]).includes(value);
}

export function isValidRoundCategory(value: unknown): value is RoundCategory {
  return value === 'daily' || isValidCategory(value);
}

function validateQuestions(raw: unknown, filePath: string): StoredQuestion[] {
  const list =
    Array.isArray(raw)
      ? raw
      : raw && typeof raw === 'object' && Array.isArray((raw as { questions?: unknown }).questions)
        ? (raw as { questions: unknown[] }).questions
        : null;

  if (!list) {
    throw new Error(`Invalid question bank format in ${filePath}: expected { questions: [...] }`);
  }

  const seenIds = new Set<string>();
  const validated: StoredQuestion[] = [];

  for (let i = 0; i < list.length; i += 1) {
    const item = list[i] as Record<string, unknown> | null;
    if (!item || typeof item !== 'object') {
      throw new Error(`Invalid question entry at index ${i} in ${filePath}`);
    }
    const id = typeof item.id === 'string' ? item.id.trim() : '';
    const category = item.category;
    const prompt = typeof item.prompt === 'string' ? item.prompt.trim() : '';
    const options = item.options;
    const answerIndex = item.answerIndex;

    if (!id || seenIds.has(id)) {
      throw new Error(`Missing or duplicate question id at index ${i} in ${filePath}`);
    }
    if (!isValidCategory(category)) {
      throw new Error(`Invalid category "${String(category)}" for question ${id}`);
    }
    if (!prompt) {
      throw new Error(`Empty prompt for question ${id}`);
    }
    if (
      !Array.isArray(options) ||
      options.length !== 4 ||
      options.some((opt) => typeof opt !== 'string' || opt.trim().length === 0)
    ) {
      throw new Error(`Question ${id} must have exactly 4 non-empty option strings`);
    }
    if (typeof answerIndex !== 'number' || !Number.isInteger(answerIndex) || answerIndex < 0 || answerIndex > 3) {
      throw new Error(`Question ${id} has invalid answerIndex: ${String(answerIndex)}`);
    }

    seenIds.add(id);
    validated.push({
      id,
      category,
      prompt,
      options: [options[0], options[1], options[2], options[3]] as [string, string, string, string],
      answerIndex,
    });
  }

  for (const cat of CATEGORIES) {
    const count = validated.filter((q) => q.category === cat).length;
    if (count < QUESTIONS_PER_ROUND) {
      throw new Error(
        `Question bank ${filePath} has only ${count} questions for "${cat}" (need at least ${QUESTIONS_PER_ROUND})`,
      );
    }
  }

  return validated;
}

export interface LoadQuestionBankOptions {
  questionsPath?: string | null;
  questionsJsonBase64?: string | null;
  nodeEnv?: string;
  /** Optional override for the default local gitignored path (primarily for tests). */
  defaultPrivatePath?: string | null;
}

export function loadQuestionBank(
  input: string | null | LoadQuestionBankOptions = {},
): QuestionBank {
  const opts: LoadQuestionBankOptions =
    typeof input === 'string' || input === null ? { questionsPath: input } : input;

  const isProd = (opts.nodeEnv ?? process.env.NODE_ENV ?? 'development') === 'production';
  const privateDefaultPath =
    opts.defaultPrivatePath !== undefined
      ? opts.defaultPrivatePath
      : resolve(dataDir, 'questions.json');
  const samplePath = resolve(dataDir, 'questions.sample.json');

  // Priority 1: Explicit file path (e.g., Render Secret File via QUESTIONS_PATH)
  if (opts.questionsPath) {
    const chosenPath = resolve(opts.questionsPath);
    if (!existsSync(chosenPath)) {
      throw new Error(`Configured QUESTIONS_PATH does not exist: ${chosenPath}`);
    }
    const source: 'private' | 'sample' = chosenPath === samplePath ? 'sample' : 'private';
    if (isProd && source === 'sample') {
      throw new Error(
        'Refusing to start in production with the sample question bank; provide a private bank via QUESTIONS_PATH or QUESTIONS_JSON_BASE64',
      );
    }
    const parsed = JSON.parse(readFileSync(chosenPath, 'utf8')) as unknown;
    const questions = validateQuestions(parsed, chosenPath);
    return { source, filePath: chosenPath, questions };
  }

  // Priority 2: Base64-encoded JSON in environment variable (QUESTIONS_JSON_BASE64)
  if (opts.questionsJsonBase64) {
    let decodedUtf8: string;
    try {
      const cleaned = opts.questionsJsonBase64.replace(/\s+/g, '');
      const buf = Buffer.from(cleaned, 'base64');
      if (buf.length === 0) {
        throw new Error('empty base64 payload');
      }
      decodedUtf8 = buf.toString('utf8');
    } catch (err) {
      throw new Error(
        `Failed to base64-decode QUESTIONS_JSON_BASE64: ${err instanceof Error ? err.message : String(err)}`,
        { cause: err },
      );
    }
    let parsed: unknown;
    try {
      parsed = JSON.parse(decodedUtf8) as unknown;
    } catch (err) {
      throw new Error(
        `QUESTIONS_JSON_BASE64 did not decode to valid JSON: ${err instanceof Error ? err.message : String(err)}`,
        { cause: err },
      );
    }
    const questions = validateQuestions(parsed, 'env:QUESTIONS_JSON_BASE64');
    return {
      source: 'private',
      filePath: 'env:QUESTIONS_JSON_BASE64',
      questions,
    };
  }

  // Priority 3: Local gitignored apps/api/data/questions.json
  if (privateDefaultPath && existsSync(privateDefaultPath)) {
    const parsed = JSON.parse(readFileSync(privateDefaultPath, 'utf8')) as unknown;
    const questions = validateQuestions(parsed, privateDefaultPath);
    return {
      source: 'private',
      filePath: privateDefaultPath,
      questions,
    };
  }

  // Priority 4: Sample bank fallback (strictly disallowed in production)
  if (isProd) {
    throw new Error(
      'Refusing to start in production without a private question bank; set QUESTIONS_PATH (e.g. Render Secret File) or QUESTIONS_JSON_BASE64',
    );
  }

  const parsed = JSON.parse(readFileSync(samplePath, 'utf8')) as unknown;
  const questions = validateQuestions(parsed, samplePath);
  return {
    source: 'sample',
    filePath: samplePath,
    questions,
  };
}

export function toPublicQuestion(q: StoredQuestion): PublicQuestion {
  return {
    id: q.id,
    prompt: q.prompt,
    options: [q.options[0], q.options[1], q.options[2], q.options[3]],
  };
}

export function getUtcDateString(nowSec: number): string {
  return new Date(nowSec * 1000).toISOString().slice(0, 10);
}

/**
 * Selects 10 questions for a round.
 * - Category mode: cryptographically shuffled 10 questions from that category.
 * - Daily mode: deterministic 10-question order seeded by the UTC date so all players share the same daily quiz.
 */
export function selectRoundQuestions(
  bank: QuestionBank,
  category: RoundCategory,
  nowSec: number,
): StoredQuestion[] {
  if (category === 'daily') {
    const dateKey = getUtcDateString(nowSec);
    const ranked = bank.questions.map((q) => {
      const sortHash = createHash('sha256')
        .update(`questar-daily-v1:${dateKey}:${q.id}`, 'utf8')
        .digest('hex');
      return { q, sortHash };
    });
    ranked.sort((a, b) => (a.sortHash < b.sortHash ? -1 : a.sortHash > b.sortHash ? 1 : 0));
    return ranked.slice(0, QUESTIONS_PER_ROUND).map((entry) => entry.q);
  }

  const pool = bank.questions.filter((q) => q.category === category);
  const copy = [...pool];
  for (let i = copy.length - 1; i > 0; i -= 1) {
    const j = randomInt(i + 1);
    const tmp = copy[i]!;
    copy[i] = copy[j]!;
    copy[j] = tmp;
  }
  return copy.slice(0, QUESTIONS_PER_ROUND);
}

/**
 * Builds the exact v1 canonical JSON string documented in README.md and docs/STAKING-DEPLOYMENT.md:
 * `{"v":1,"round_id":"<decimal u64>","questions":[{"id":"...","prompt":"...","options":["...","...","...","..."]}],"answers":[...],"salt":"<64 lowercase hex>"}`
 */
export function buildCanonicalCommitmentJson(input: CanonicalCommitmentInput): string {
  if (!/^\d+$/.test(input.roundId)) {
    throw new Error(`roundId must be a base-10 unsigned integer string, got: ${input.roundId}`);
  }
  if (!/^[0-9a-f]{64}$/.test(input.saltHex)) {
    throw new Error('saltHex must be 64 lowercase hexadecimal characters (32 bytes)');
  }
  if (input.questions.length !== QUESTIONS_PER_ROUND || input.answers.length !== QUESTIONS_PER_ROUND) {
    throw new Error(`Expected ${QUESTIONS_PER_ROUND} questions and answers`);
  }

  const payload = {
    v: 1,
    round_id: input.roundId,
    questions: input.questions.map((q) => ({
      id: q.id,
      prompt: q.prompt,
      options: [q.options[0], q.options[1], q.options[2], q.options[3]],
    })),
    answers: input.answers.map((a) => {
      if (!Number.isInteger(a) || a < 0 || a > 3) {
        throw new Error(`Invalid answer index in commitment: ${a}`);
      }
      return a;
    }),
    salt: input.saltHex,
  };

  return JSON.stringify(payload);
}

export function computeCommitmentHash(canonicalJson: string): string {
  return createHash('sha256').update(canonicalJson, 'utf8').digest('hex');
}

export function buildRoundCommitment(
  roundId: string,
  selected: readonly StoredQuestion[],
  saltHex: string = randomBytes(32).toString('hex'),
): BuiltCommitment {
  const questions = selected.map(toPublicQuestion);
  const answers = selected.map((q) => q.answerIndex);
  const canonicalJson = buildCanonicalCommitmentJson({
    roundId,
    questions,
    answers,
    saltHex,
  });
  const commitmentHash = computeCommitmentHash(canonicalJson);
  return {
    questions,
    answers,
    saltHex,
    canonicalJson,
    commitmentHash,
  };
}

export function scoreAnswers(
  correctAnswers: readonly number[],
  submittedAnswers: readonly unknown[],
): number {
  let score = 0;
  for (let i = 0; i < correctAnswers.length; i += 1) {
    const submitted = submittedAnswers[i];
    if (typeof submitted === 'number' && Number.isInteger(submitted) && submitted === correctAnswers[i]) {
      score += 1;
    }
  }
  return score;
}

/**
 * Exact integer payout math matching `contracts/questar/src/lib.rs`:
 * - 10/10 -> 2.0x (`stake * 2`)
 * - 8-9/10 -> 1.5x (`stake + stake / 2`)
 * - 7/10 -> 1.2x (`stake + stake / 5`)
 * - 0-6/10 -> 0.0x (`0`)
 */
export function computePayoutStroops(stakeStroops: bigint, score: number): bigint {
  if (!Number.isInteger(score) || score < 0 || score > QUESTIONS_PER_ROUND) {
    throw new Error(`Invalid score: ${score}`);
  }
  if (score === 10) return stakeStroops * 2n;
  if (score === 8 || score === 9) return stakeStroops + stakeStroops / 2n;
  if (score === 7) return stakeStroops + stakeStroops / 5n;
  return 0n;
}
