import { randomBytes } from 'node:crypto';
import cors from 'cors';
import express, { type Express, type Request, type Response } from 'express';
import { StrKey } from '@stellar/stellar-sdk';
import { buildVerifyMessage, verifyPlayerSignature } from './auth.js';
import { SqliteVerifierStore, type TriviaQuestion } from './db.js';
import { createRateLimiter } from './rateLimit.js';
import { encodeCanonicalAnswers, scoreAnswers } from './scoring.js';
import { seedDemoQuest } from './seed.js';
import {
  getConfiguredVerifierPublicKey,
  loadChainConfigFromEnv,
  revealOnChain,
  submitResultOnChain,
  type ChainTxReceipt,
  type RevealOnChainInput,
  type SubmitResultInput,
  type SubmitResultReceipt,
  type VerifierChainConfig,
} from './soroban.js';

export interface VerifierAppOptions {
  store?: SqliteVerifierStore;
  dbPath?: string;
  chainConfig?: VerifierChainConfig;
  corsOrigin?: string;
  rateLimitWindowMs?: number;
  rateLimitMax?: number;
  nowMs?: () => number;
  submitter?: (
    input: SubmitResultInput,
    config: VerifierChainConfig,
  ) => Promise<SubmitResultReceipt>;
  revealer?: (
    input: RevealOnChainInput,
    config: VerifierChainConfig,
  ) => Promise<ChainTxReceipt>;
}

function parseAllowedOrigins(raw: string): string[] {
  return raw
    .split(',')
    .map((entry) => entry.trim().replace(/\/+$/, ''))
    .filter((entry) => entry.length > 0);
}

function isValidQuestion(value: unknown): value is TriviaQuestion {
  if (!value || typeof value !== 'object') return false;
  const q = value as Record<string, unknown>;
  return (
    typeof q.id === 'string' &&
    q.id.trim().length > 0 &&
    typeof q.prompt === 'string' &&
    q.prompt.trim().length > 0 &&
    Array.isArray(q.options) &&
    q.options.length === 4 &&
    q.options.every((opt) => typeof opt === 'string')
  );
}

/**
 * Builds the Express verifier application without binding to a port so it can
 * be imported directly in unit and integration tests.
 */
export function createVerifierApp(options: VerifierAppOptions = {}): Express {
  const app = express();
  const dbPath =
    options.dbPath ??
    process.env.VERIFIER_DB_PATH ??
    './data/questar-verifier.db';
  const store = options.store ?? new SqliteVerifierStore(dbPath);
  const chainConfig = options.chainConfig ?? loadChainConfigFromEnv();
  const submitter = options.submitter ?? submitResultOnChain;
  const revealer = options.revealer ?? revealOnChain;
  const nowMs = options.nowMs ?? (() => Date.now());
  const allowedOrigins = parseAllowedOrigins(
    options.corsOrigin ?? process.env.CORS_ORIGIN ?? 'http://localhost:5173',
  );
  const rateLimitWindowMs =
    options.rateLimitWindowMs ??
    Number(process.env.RATE_LIMIT_WINDOW_MS || 60_000);
  const rateLimitMax =
    options.rateLimitMax ?? Number(process.env.RATE_LIMIT_MAX || 60);

  app.set('trust proxy', 1);

  app.use(
    cors({
      origin: (requestOrigin, callback) => {
        // Allow non-browser / same-origin requests with no Origin header.
        if (!requestOrigin) {
          callback(null, true);
          return;
        }
        const normalized = requestOrigin.replace(/\/+$/, '');
        if (
          allowedOrigins.includes('*') ||
          allowedOrigins.includes(normalized)
        ) {
          callback(null, true);
        } else {
          callback(null, false);
        }
      },
    }),
  );
  app.use(
    createRateLimiter({
      windowMs: rateLimitWindowMs,
      maxRequests: rateLimitMax,
      nowMs,
      skipPaths: ['/health'],
    }),
  );
  app.use(express.json({ limit: '64kb' }));

  app.get('/health', (_req: Request, res: Response) => {
    res.json({
      ok: true,
      service: 'questar-verifier',
      network: 'testnet',
      dryRun: chainConfig.dryRun,
      contractId: chainConfig.contractId || null,
      contractConfigured: Boolean(chainConfig.contractId),
      verifierPublicKey: getConfiguredVerifierPublicKey(chainConfig),
    });
  });

  app.get('/api/nonce', (_req: Request, res: Response) => {
    const issued = store.issueNonce(nowMs());
    res.json(issued);
  });

  app.get('/api/quests/:id/questions', (req: Request, res: Response) => {
    const questId = String(req.params.id ?? '');
    if (!/^\d+$/.test(questId)) {
      res.status(400).json({ error: 'Invalid quest id.' });
      return;
    }

    const publicQuest = store.getQuestQuestions(questId);
    if (!publicQuest) {
      res.status(404).json({ error: `Quest #${questId} not found.` });
      return;
    }

    // Explicitly return only public metadata & questions (never answerKey or salt).
    res.json({
      questId: publicQuest.questId,
      title: publicQuest.title,
      description: publicQuest.description,
      passThreshold: publicQuest.passThreshold,
      questions: publicQuest.questions,
    });
  });

  /**
   * Creates a quest's question set, generates a random salt server-side (if not
   * supplied), computes `sha256(answers || salt)`, persists in SQLite, and
   * returns ONLY the commitment (never exposing answers or salt).
   *
   * When `questId` is omitted, stores a draft under `draft_<hex>` that can be
   * bound to the confirmed on-chain `quest_id` via `POST /api/quests/:draftId/bind`.
   */
  app.post('/api/quests', (req: Request, res: Response) => {
    const {
      questId,
      title,
      description,
      questions,
      answerKey,
      salt,
      passThreshold,
      answerCommitHex,
    } = req.body ?? {};

    const hasExplicitQuestId =
      typeof questId === 'string' && questId.trim().length > 0;
    if (hasExplicitQuestId && !/^\d+$/.test(questId)) {
      res.status(400).json({ error: 'questId must be a numeric string.' });
      return;
    }

    if (
      !Array.isArray(answerKey) ||
      answerKey.length === 0 ||
      !answerKey.every((item) => typeof item === 'string') ||
      typeof passThreshold !== 'number' ||
      !Number.isInteger(passThreshold) ||
      passThreshold < 1 ||
      passThreshold > 100
    ) {
      res.status(400).json({
        error:
          'Invalid payload. Required: answerKey (non-empty string[]), passThreshold (1..100), optional questId, questions, salt.',
      });
      return;
    }

    let validatedQuestions: TriviaQuestion[] = [];
    if (questions !== undefined) {
      if (!Array.isArray(questions) || !questions.every(isValidQuestion)) {
        res.status(400).json({
          error:
            'questions must be an array of { id, prompt, options: [string, string, string, string] }.',
        });
        return;
      }
      validatedQuestions = questions;
    }

    const effectiveSalt =
      typeof salt === 'string' && salt.trim().length > 0
        ? salt
        : randomBytes(16).toString('hex');
    const storageKey = hasExplicitQuestId
      ? questId
      : `draft_${randomBytes(8).toString('hex')}`;

    try {
      const record = store.registerQuest({
        questId: storageKey,
        title: typeof title === 'string' ? title : '',
        description: typeof description === 'string' ? description : '',
        questions: validatedQuestions,
        answerKey,
        salt: effectiveSalt,
        passThreshold,
        answerCommitHex:
          typeof answerCommitHex === 'string' ? answerCommitHex : undefined,
        nowMs: nowMs(),
      });

      // Never return answerKey or salt!
      res.status(201).json({
        questId: hasExplicitQuestId ? record.questId : null,
        draftId: hasExplicitQuestId ? null : record.questId,
        passThreshold: record.passThreshold,
        questionCount: record.answerKey.length,
        answerCommitHex: record.answerCommitHex,
      });
    } catch (err) {
      res.status(400).json({
        error:
          err instanceof Error ? err.message : 'Failed to register quest key.',
      });
    }
  });

  /**
   * Binds a server-side draft (`draft_<hex>`) to its confirmed on-chain numeric `questId`.
   */
  app.post('/api/quests/:draftId/bind', (req: Request, res: Response) => {
    const draftId = String(req.params.draftId ?? '');
    const { questId } = req.body ?? {};
    if (typeof questId !== 'string' || !/^\d+$/.test(questId)) {
      res.status(400).json({ error: 'questId must be a numeric string.' });
      return;
    }
    const bound = store.bindDraftQuest(draftId, questId);
    if (!bound) {
      res.status(404).json({ error: `Draft "${draftId}" not found.` });
      return;
    }
    res.json({
      questId: bound.questId,
      passThreshold: bound.passThreshold,
      questionCount: bound.answerKey.length,
      answerCommitHex: bound.answerCommitHex,
    });
  });

  /**
   * Seeds the 10-question Stellar demo quest from `verifier/data/demo-quest.seed.json`
   * with a runtime-generated random salt stored only in SQLite.
   */
  app.post('/api/quests/seed-demo', (req: Request, res: Response) => {
    const { questId } = req.body ?? {};
    const targetId =
      typeof questId === 'string' && /^\d+$/.test(questId)
        ? questId
        : `draft_${randomBytes(8).toString('hex')}`;
    try {
      const info = seedDemoQuest(store, targetId);
      res.status(info.alreadyExisted ? 200 : 201).json({
        questId: /^\d+$/.test(info.questId) ? info.questId : null,
        draftId: /^\d+$/.test(info.questId) ? null : info.questId,
        title: info.title,
        description: info.description,
        passThreshold: info.passThreshold,
        questionCount: info.questionCount,
        answerCommitHex: info.answerCommitHex,
        alreadyExisted: info.alreadyExisted,
      });
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Failed to seed demo quest.',
      });
    }
  });

  /**
   * Calls `reveal(quest_id, answers, salt)` on-chain after the quest deadline
   * using the answer key and salt stored in SQLite.
   */
  app.post('/api/quests/:id/reveal', async (req: Request, res: Response) => {
    const questId = String(req.params.id ?? '');
    if (!/^\d+$/.test(questId)) {
      res.status(400).json({ error: 'Invalid quest id.' });
      return;
    }

    const questKey = store.getQuestKey(questId);
    if (!questKey) {
      res.status(404).json({
        error: `No answer key stored for quest #${questId}.`,
      });
      return;
    }

    try {
      const answers = encodeCanonicalAnswers(questKey.answerKey);
      const salt = Buffer.from(questKey.salt, 'utf8');
      const receipt = await revealer(
        { questId: BigInt(questId), answers, salt },
        chainConfig,
      );
      res.json({
        questId,
        txHash: receipt.txHash,
        explorerUrl: receipt.explorerUrl,
        status: receipt.status,
        mode: receipt.mode,
      });
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Reveal transaction failed.',
      });
    }
  });

  app.post('/api/verify', async (req: Request, res: Response) => {
    const { questId, player, answers, nonce, signature } = req.body ?? {};

    if (
      typeof questId !== 'string' ||
      !/^\d+$/.test(questId) ||
      typeof player !== 'string' ||
      !StrKey.isValidEd25519PublicKey(player) ||
      !Array.isArray(answers) ||
      !answers.every((item) => typeof item === 'string') ||
      typeof nonce !== 'string' ||
      nonce.trim().length === 0 ||
      typeof signature !== 'string' ||
      signature.trim().length === 0
    ) {
      res.status(400).json({
        error:
          'Invalid payload. Required: questId (numeric string), player (valid Stellar G... address), answers (string[]), nonce (string), signature (string).',
      });
      return;
    }

    const currentTime = nowMs();

    // 1. Validate nonce existence, single-use status, and 5-minute TTL before scoring.
    const nonceCheck = store.checkNonce(nonce, currentTime);
    if (!nonceCheck.ok) {
      const reasonMessages = {
        unknown: 'Unknown nonce. Request a fresh nonce from GET /api/nonce.',
        replayed: 'Nonce has already been used (replay rejected).',
        expired: 'Nonce has expired. Request a fresh nonce from GET /api/nonce.',
      } as const;
      res.status(401).json({ error: reasonMessages[nonceCheck.reason] });
      return;
    }

    // 2. Verify Ed25519 signature over "questar:verify:<quest_id>:<nonce>" against player's G-address.
    const expectedMessage = buildVerifyMessage(questId, nonce);
    if (!verifyPlayerSignature(player, expectedMessage, signature)) {
      res.status(401).json({
        error: `Invalid player signature over "${expectedMessage}".`,
      });
      return;
    }

    // 3. Atomically consume nonce to block concurrent replays.
    if (!store.consumeNonce(nonce, player, currentTime)) {
      res.status(401).json({
        error: 'Nonce could not be consumed (replayed or expired).',
      });
      return;
    }

    // 4. Score against stored answer key and submit result on-chain.
    const questKey = store.getQuestKey(questId);
    if (!questKey) {
      res.status(404).json({
        error: `No answer key registered for quest #${questId}.`,
      });
      return;
    }

    try {
      const scored = scoreAnswers(
        answers,
        questKey.answerKey,
        questKey.passThreshold,
      );

      const submission = await submitter(
        {
          questId: BigInt(questId),
          player,
          score: scored.score,
        },
        chainConfig,
      );

      res.json({
        questId,
        player,
        ...scored,
        txHash: submission.txHash,
        explorerUrl: submission.explorerUrl,
        submission,
      });
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Verification failed.',
      });
    }
  });

  return app;
}
