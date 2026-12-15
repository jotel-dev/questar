import cors from 'cors';
import express, { type Express, type Request, type Response } from 'express';
import { StrKey } from '@stellar/stellar-sdk';
import { buildVerifyMessage, verifyPlayerSignature } from './auth.js';
import { SqliteVerifierStore, type TriviaQuestion } from './db.js';
import { scoreAnswers } from './scoring.js';
import {
  getConfiguredVerifierPublicKey,
  loadChainConfigFromEnv,
  submitResultOnChain,
  type SubmitResultInput,
  type SubmitResultReceipt,
  type VerifierChainConfig,
} from './soroban.js';

export interface VerifierAppOptions {
  store?: SqliteVerifierStore;
  dbPath?: string;
  chainConfig?: VerifierChainConfig;
  corsOrigin?: string;
  nowMs?: () => number;
  submitter?: (
    input: SubmitResultInput,
    config: VerifierChainConfig,
  ) => Promise<SubmitResultReceipt>;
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
  const nowMs = options.nowMs ?? (() => Date.now());

  app.use(
    cors({
      origin:
        options.corsOrigin ??
        process.env.CORS_ORIGIN ??
        'http://localhost:5173',
    }),
  );
  app.use(express.json({ limit: '64kb' }));

  app.get('/health', (_req: Request, res: Response) => {
    res.json({
      ok: true,
      service: 'questar-verifier',
      network: 'testnet',
      dryRun: chainConfig.dryRun,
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

    if (
      typeof questId !== 'string' ||
      !/^\d+$/.test(questId) ||
      !Array.isArray(answerKey) ||
      !answerKey.every((item) => typeof item === 'string') ||
      typeof salt !== 'string' ||
      typeof passThreshold !== 'number' ||
      !Number.isInteger(passThreshold) ||
      passThreshold < 1 ||
      passThreshold > 100
    ) {
      res.status(400).json({
        error:
          'Invalid payload. Required: questId (numeric string), answerKey (string[]), salt (string), passThreshold (1..100).',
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

    try {
      const record = store.registerQuest({
        questId,
        title: typeof title === 'string' ? title : '',
        description: typeof description === 'string' ? description : '',
        questions: validatedQuestions,
        answerKey,
        salt,
        passThreshold,
        answerCommitHex:
          typeof answerCommitHex === 'string' ? answerCommitHex : undefined,
        nowMs: nowMs(),
      });

      res.status(201).json({
        questId: record.questId,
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
