import cors from 'cors';
import express, { type Express, type Request, type Response } from 'express';
import { StrKey } from '@stellar/stellar-sdk';
import { QuestKeyStore, scoreAnswers } from './scoring.js';
import {
  getConfiguredVerifierPublicKey,
  loadChainConfigFromEnv,
  submitResultOnChain,
  type SubmitResultInput,
  type SubmitResultReceipt,
  type VerifierChainConfig,
} from './soroban.js';

export interface VerifierAppOptions {
  keyStore?: QuestKeyStore;
  chainConfig?: VerifierChainConfig;
  corsOrigin?: string;
  submitter?: (
    input: SubmitResultInput,
    config: VerifierChainConfig,
  ) => Promise<SubmitResultReceipt>;
}

/**
 * Builds the Express verifier application without binding to a port so it can
 * be imported directly in unit and integration tests.
 */
export function createVerifierApp(options: VerifierAppOptions = {}): Express {
  const app = express();
  const keyStore = options.keyStore ?? new QuestKeyStore();
  const chainConfig = options.chainConfig ?? loadChainConfigFromEnv();
  const submitter = options.submitter ?? submitResultOnChain;

  app.use(
    cors({
      origin: options.corsOrigin ?? process.env.CORS_ORIGIN ?? 'http://localhost:5173',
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

  app.post('/api/quests', (req: Request, res: Response) => {
    const { questId, answerKey, salt, passThreshold, answerCommitHex } =
      req.body ?? {};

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

    try {
      const record = keyStore.register({
        questId,
        answerKey,
        salt,
        passThreshold,
        answerCommitHex:
          typeof answerCommitHex === 'string' ? answerCommitHex : undefined,
      });

      res.status(201).json({
        questId: record.questId,
        passThreshold: record.passThreshold,
        questionCount: record.answerKey.length,
        answerCommitHex: record.answerCommitHex,
      });
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Failed to register quest key.',
      });
    }
  });

  app.post('/api/verify', async (req: Request, res: Response) => {
    const { questId, player, answers } = req.body ?? {};

    if (
      typeof questId !== 'string' ||
      !/^\d+$/.test(questId) ||
      typeof player !== 'string' ||
      !StrKey.isValidEd25519PublicKey(player) ||
      !Array.isArray(answers) ||
      !answers.every((item) => typeof item === 'string')
    ) {
      res.status(400).json({
        error:
          'Invalid payload. Required: questId (numeric string), player (valid Stellar G... address), answers (string[]).',
      });
      return;
    }

    const questKey = keyStore.get(questId);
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
