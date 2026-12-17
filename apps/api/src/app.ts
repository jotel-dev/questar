import { randomBytes } from 'node:crypto';
import cors from '@fastify/cors';
import rateLimit from '@fastify/rate-limit';
import Fastify, { type FastifyInstance, type FastifyReply, type FastifyRequest } from 'fastify';
import {
  consumeChallengeAndVerify,
  createSessionToken,
  extractBearerToken,
  isValidStellarAddress,
  issueChallenge,
  verifySessionToken,
} from './auth.js';
import {
  CONTRACT_TIMEOUT_SECONDS,
  QUESTIONS_PER_ROUND,
  loadConfig,
  parseCorsOrigins,
  type ApiConfig,
} from './config.js';
import { createDatabase, type Database } from './db.js';
import {
  buildRoundCommitment,
  computePayoutStroops,
  getUtcDateString,
  isValidCategory,
  isValidRoundCategory,
  loadQuestionBank,
  scoreAnswers,
  selectRoundQuestions,
  toPublicQuestion,
  type PublicQuestion,
  type QuestionBank,
  type RoundCategory,
} from './questions.js';
import { SettlementService, type ClockFn } from './settlement.js';
import { SorobanChainClient, type ChainClient } from './soroban.js';

export interface BuildAppOptions {
  config?: Partial<ApiConfig>;
  db?: Database;
  chainClient?: ChainClient;
  questionBank?: QuestionBank;
  clock?: ClockFn;
  startSweeper?: boolean;
  logger?: boolean;
}

export interface QuestarAppContext {
  app: FastifyInstance;
  config: ApiConfig;
  db: Database;
  chain: ChainClient;
  questionBank: QuestionBank;
  settlement: SettlementService;
  close(): Promise<void>;
}

interface RoundSessionRow extends Record<string, unknown> {
  round_id: string;
  player: string;
  token: string;
  category: string;
  stake_stroops: string;
  max_payout_stroops: string;
  round_created_at: string | number;
  status: string;
  questions_json: string;
  answers_json: string;
  salt_hex: string;
  canonical_json: string;
  commitment_hash: string;
  commit_tx_hash: string | null;
  commit_confirmed_at: string | number | null;
  submission_deadline: string | number | null;
  player_answers_json: string | null;
  score: number | null;
  payout_stroops: string | null;
  timed_out_unsubmitted: boolean;
  submitted_at: string | number | null;
  resolve_tx_hash: string | null;
  resolve_confirmed_at: string | number | null;
  created_at: string | number;
  updated_at: string | number;
}

export interface RoundRevealPayload {
  roundId: string;
  questions: PublicQuestion[];
  answers: number[];
  salt: string;
  canonicalJson: string;
  commitmentHash: string;
}

function buildRevealIfConfirmed(row: RoundSessionRow): RoundRevealPayload | null {
  if (row.status !== 'resolved' || row.resolve_confirmed_at === null) {
    return null;
  }
  return {
    roundId: row.round_id,
    questions: JSON.parse(row.questions_json) as PublicQuestion[],
    answers: JSON.parse(row.answers_json) as number[],
    salt: row.salt_hex,
    canonicalJson: row.canonical_json,
    commitmentHash: row.commitment_hash,
  };
}

function normalizeRoundId(raw: unknown): string | null {
  if (typeof raw === 'number' && Number.isSafeInteger(raw) && raw > 0) {
    return String(raw);
  }
  if (typeof raw === 'string' && /^[1-9]\d*$/.test(raw.trim())) {
    return raw.trim();
  }
  return null;
}

export async function buildApp(options: BuildAppOptions = {}): Promise<QuestarAppContext> {
  const config = loadConfig(options.config);
  const ownsDb = !options.db;
  const db = options.db ?? (await createDatabase(config));
  const chain = options.chainClient ?? new SorobanChainClient(config);
  const questionBank =
    options.questionBank ??
    loadQuestionBank({
      questionsPath: config.questionsPath,
      questionsJsonBase64: config.questionsJsonBase64,
      nodeEnv: config.nodeEnv,
    });
  const nowSec: ClockFn = options.clock ?? (() => Math.floor(Date.now() / 1000));

  const app = Fastify({
    logger: options.logger ?? false,
  });

  const settlement = new SettlementService(
    db,
    chain,
    nowSec,
    config.sweeperIntervalMs,
    {
      info: (msg, meta) => app.log.info(meta ?? {}, msg),
      warn: (msg, meta) => app.log.warn(meta ?? {}, msg),
      error: (msg, meta) => app.log.error(meta ?? {}, msg),
    },
  );

  const allowedOrigins = parseCorsOrigins(config.corsOrigin);
  await app.register(cors, {
    origin: (origin, cb) => {
      if (!origin || allowedOrigins === true) {
        cb(null, true);
        return;
      }
      const normalized = origin.trim().replace(/\/+$/, '');
      cb(null, allowedOrigins.includes(normalized));
    },
    methods: ['GET', 'POST', 'OPTIONS'],
  });

  await app.register(rateLimit, {
    max: config.rateLimitMax,
    timeWindow: '1 minute',
    allowList: (req) => req.url === '/health',
  });

  function requireSession(req: FastifyRequest, reply: FastifyReply): string | null {
    const bearer = extractBearerToken(req.headers.authorization);
    if (!bearer) {
      void reply.code(401).send({ error: 'Missing Bearer session token' });
      return null;
    }
    const payload = verifySessionToken(bearer, config.sessionHmacSecret, nowSec());
    if (!payload) {
      void reply.code(401).send({ error: 'Invalid or expired session token' });
      return null;
    }
    return payload.sub;
  }

  // --- Health ---
  app.get('/health', async () => {
    const pendingRes = await db.query<{ count: string | number }>(
      `SELECT COUNT(*) AS count FROM settlement_jobs WHERE status IN ('pending', 'in_progress')`,
    );
    return {
      ok: true,
      service: 'questar-api',
      asset: 'XLM',
      db: db.kind,
      contractId: config.contractId,
      xlmSacId: config.xlmSacId,
      questionBankSource: questionBank.source,
      questionCount: questionBank.questions.length,
      pendingSettlements: Number(pendingRes.rows[0]?.count ?? 0),
    };
  });

  // --- Auth: GET /api/challenge?address=G... ---
  app.get('/api/challenge', async (req, reply) => {
    const query = req.query as { address?: unknown };
    if (!isValidStellarAddress(query.address)) {
      return reply.code(400).send({ error: 'Valid Stellar public key (G...) is required' });
    }
    const challenge = await issueChallenge(db, query.address, nowSec());
    return {
      address: challenge.address,
      nonce: challenge.nonce,
      message: challenge.message,
      issuedAt: challenge.issuedAt,
      expiresAt: challenge.expiresAt,
    };
  });

  // --- Auth: POST /api/session ---
  app.post('/api/session', async (req, reply) => {
    const body = (req.body ?? {}) as {
      address?: unknown;
      nonce?: unknown;
      signature?: unknown;
    };

    if (!isValidStellarAddress(body.address)) {
      return reply.code(400).send({ error: 'Valid Stellar public key (G...) is required' });
    }
    if (typeof body.nonce !== 'string' || body.nonce.trim().length < 16) {
      return reply.code(400).send({ error: 'Valid nonce is required' });
    }
    if (typeof body.signature !== 'string' || body.signature.trim().length === 0) {
      return reply.code(400).send({ error: 'SEP-53 signature is required' });
    }

    const now = nowSec();
    const check = await consumeChallengeAndVerify(
      db,
      body.address,
      body.nonce.trim(),
      body.signature.trim(),
      now,
    );
    if (!check.ok) {
      return reply.code(401).send({ error: check.reason });
    }

    const session = createSessionToken(body.address, config.sessionHmacSecret, now);
    return {
      address: body.address,
      token: session.token,
      expiresAt: session.expiresAt,
    };
  });

  // --- Staked Gameplay: POST /api/round-questions ---
  app.post('/api/round-questions', async (req, reply) => {
    const player = requireSession(req, reply);
    if (!player) return;

    const body = (req.body ?? {}) as {
      roundId?: unknown;
      category?: unknown;
    };

    const roundId = normalizeRoundId(body.roundId);
    if (!roundId) {
      return reply.code(400).send({ error: 'Valid positive integer roundId is required' });
    }

    const category: RoundCategory =
      body.category === undefined || body.category === null || body.category === ''
        ? 'General Knowledge'
        : isValidRoundCategory(body.category)
          ? body.category
          : (null as never);

    if (!category) {
      return reply.code(400).send({
        error: 'Invalid category; expected Mathematics, Geography, History, General Knowledge, or daily',
      });
    }

    const existingRes = await db.query<RoundSessionRow>(
      'SELECT * FROM round_sessions WHERE round_id = $1',
      [roundId],
    );
    let row = existingRes.rows[0];

    if (row) {
      if (row.player !== player) {
        return reply.code(403).send({ error: 'Round belongs to another player' });
      }
      if (row.status !== 'committing') {
        return {
          roundId: row.round_id,
          category: row.category,
          status: row.status,
          commitmentHash: row.commitment_hash,
          commitTxHash: row.commit_tx_hash,
          submissionDeadline:
            row.submission_deadline !== null ? Number(row.submission_deadline) : null,
          questions: JSON.parse(row.questions_json) as PublicQuestion[],
          reused: true,
        };
      }
    }

    // Verify on-chain round ownership, XLM-only asset, Open status, and remaining time window.
    let onChainRound;
    try {
      onChainRound = await chain.getRound(roundId);
    } catch (err) {
      return reply.code(503).send({
        error: 'Failed to read round state from Stellar RPC',
        detail: err instanceof Error ? err.message : String(err),
      });
    }
    if (!onChainRound) {
      return reply.code(404).send({ error: 'Round not found on-chain' });
    }
    if (onChainRound.player !== player) {
      return reply.code(403).send({ error: 'On-chain round belongs to another player' });
    }
    if (onChainRound.token !== config.xlmSacId) {
      return reply.code(400).send({ error: 'Only native XLM rounds are supported' });
    }
    if (onChainRound.status !== 'Open') {
      return reply.code(409).send({
        error: `Round is not open on-chain (status: ${onChainRound.status})`,
      });
    }

    const now = nowSec();
    const latestSafeDeadline =
      onChainRound.createdAt + CONTRACT_TIMEOUT_SECONDS - config.settlementBufferSeconds;
    if (now >= latestSafeDeadline - 10) {
      return reply.code(409).send({
        error:
          'Round is too close to the 7,200-second on-chain timeout to serve questions safely; wait to claim_timeout on-chain',
      });
    }

    if (!row) {
      let existingOnChainCommit: string | null;
      try {
        existingOnChainCommit = await chain.getCommitment(roundId);
      } catch (err) {
        return reply.code(503).send({
          error: 'Failed to read round commitment from Stellar RPC',
          detail: err instanceof Error ? err.message : String(err),
        });
      }
      if (existingOnChainCommit) {
        return reply.code(409).send({
          error: 'Round already has an on-chain commitment without a matching local session',
        });
      }

      const selected = selectRoundQuestions(questionBank, category, now);
      const built = buildRoundCommitment(roundId, selected);

      const inserted = await db.query<RoundSessionRow>(
        `INSERT INTO round_sessions (
           round_id, player, token, category, stake_stroops, max_payout_stroops,
           round_created_at, status, questions_json, answers_json, salt_hex,
           canonical_json, commitment_hash, created_at, updated_at
         )
         VALUES ($1, $2, $3, $4, $5, $6, $7, 'committing', $8, $9, $10, $11, $12, $13, $13)
         ON CONFLICT (round_id) DO NOTHING
         RETURNING *`,
        [
          roundId,
          onChainRound.player,
          onChainRound.token,
          category,
          onChainRound.stake.toString(),
          onChainRound.maxPayout.toString(),
          onChainRound.createdAt,
          JSON.stringify(built.questions),
          JSON.stringify(built.answers),
          built.saltHex,
          built.canonicalJson,
          built.commitmentHash,
          now,
        ],
      );

      row = inserted.rows[0];
      if (!row) {
        // Another concurrent request created the row first; reload and handle idempotently.
        const reload = await db.query<RoundSessionRow>(
          'SELECT * FROM round_sessions WHERE round_id = $1',
          [roundId],
        );
        row = reload.rows[0];
        if (!row) {
          return reply.code(500).send({ error: 'Failed to initialize round session' });
        }
        if (row.player !== player) {
          return reply.code(403).send({ error: 'Round belongs to another player' });
        }
        if (row.status !== 'committing') {
          return {
            roundId: row.round_id,
            category: row.category,
            status: row.status,
            commitmentHash: row.commitment_hash,
            commitTxHash: row.commit_tx_hash,
            submissionDeadline:
              row.submission_deadline !== null ? Number(row.submission_deadline) : null,
            questions: JSON.parse(row.questions_json) as PublicQuestion[],
            reused: true,
          };
        }
      }
    }

    // Commit-before-serve with restart/timeout recovery:
    // Check on-chain commitment first so retries after a timed-out tx or restart recover cleanly.
    let commitTxHash: string | null = row.commit_tx_hash;
    const onChainCommitment = await chain.getCommitment(roundId);

    if (onChainCommitment) {
      if (onChainCommitment !== row.commitment_hash) {
        return reply.code(409).send({
          error: 'On-chain commitment hash does not match stored round commitment',
        });
      }
    } else {
      try {
        const committed = await chain.commitRound(roundId, row.commitment_hash);
        commitTxHash = committed.txHash;
      } catch (err) {
        // Re-check on-chain in case commitRound timed out while polling after landing on-chain.
        const postErrCommitment = await chain.getCommitment(roundId).catch(() => null);
        if (postErrCommitment !== row.commitment_hash) {
          return reply.code(503).send({
            error: 'Failed to confirm on-chain round commitment; questions were not served',
            detail: err instanceof Error ? err.message : String(err),
          });
        }
      }
    }

    const confirmedAt = nowSec();
    const submissionDeadline = Math.min(
      confirmedAt + config.submissionWindowSeconds,
      latestSafeDeadline,
    );

    const served = await db.query<RoundSessionRow>(
      `UPDATE round_sessions
       SET status = 'served',
           commit_tx_hash = COALESCE($1, commit_tx_hash),
           commit_confirmed_at = COALESCE(commit_confirmed_at, $2),
           submission_deadline = COALESCE(submission_deadline, $3),
           updated_at = $2
       WHERE round_id = $4
         AND status = 'committing'
       RETURNING *`,
      [commitTxHash, confirmedAt, submissionDeadline, roundId],
    );

    const finalRow =
      served.rows[0] ??
      (
        await db.query<RoundSessionRow>('SELECT * FROM round_sessions WHERE round_id = $1', [
          roundId,
        ])
      ).rows[0]!;

    return {
      roundId: finalRow.round_id,
      category: finalRow.category,
      status: finalRow.status,
      commitmentHash: finalRow.commitment_hash,
      commitTxHash: finalRow.commit_tx_hash,
      submissionDeadline:
        finalRow.submission_deadline !== null ? Number(finalRow.submission_deadline) : null,
      questions: JSON.parse(finalRow.questions_json) as PublicQuestion[],
      reused: false,
    };
  });

  // --- Staked Gameplay: POST /api/verify-round ---
  app.post('/api/verify-round', async (req, reply) => {
    const player = requireSession(req, reply);
    if (!player) return;

    const body = (req.body ?? {}) as {
      roundId?: unknown;
      answers?: unknown;
    };

    const roundId = normalizeRoundId(body.roundId);
    if (!roundId) {
      return reply.code(400).send({ error: 'Valid positive integer roundId is required' });
    }
    if (!Array.isArray(body.answers) || body.answers.length !== QUESTIONS_PER_ROUND) {
      return reply
        .code(400)
        .send({ error: `answers must be an array of ${QUESTIONS_PER_ROUND} selections` });
    }
    for (const ans of body.answers) {
      const ok =
        ans === null ||
        (typeof ans === 'number' && Number.isInteger(ans) && ans >= -1 && ans <= 3);
      if (!ok) {
        return reply
          .code(400)
          .send({ error: 'Each answer must be an integer 0..3, -1, or null' });
      }
    }

    const existingRes = await db.query<RoundSessionRow>(
      'SELECT * FROM round_sessions WHERE round_id = $1',
      [roundId],
    );
    const row = existingRes.rows[0];
    if (!row) {
      return reply.code(404).send({ error: 'Round session not found' });
    }
    if (row.player !== player) {
      return reply.code(403).send({ error: 'Round belongs to another player' });
    }
    if (row.status === 'committing') {
      return reply.code(409).send({ error: 'Round commitment has not been confirmed yet' });
    }
    if (row.status === 'resolving' || row.status === 'resolved') {
      return reply.code(409).send({ error: 'Round has already been scored' });
    }
    if (row.status === 'expired') {
      return reply.code(409).send({ error: 'Round has expired' });
    }

    const now = nowSec();
    if (row.submission_deadline !== null && now > Number(row.submission_deadline)) {
      return reply.code(409).send({
        error: 'Submission deadline has passed; round will be resolved with score 0',
      });
    }

    const correctAnswers = JSON.parse(row.answers_json) as number[];
    const score = scoreAnswers(correctAnswers, body.answers);
    const payoutStroops = computePayoutStroops(BigInt(row.stake_stroops), score);

    // Atomic single-scoring guard: only one caller can transition `served` -> `resolving`.
    const locked = await db.query<RoundSessionRow>(
      `UPDATE round_sessions
       SET status = 'resolving',
           player_answers_json = $1,
           score = $2,
           payout_stroops = $3,
           submitted_at = $4,
           updated_at = $4
       WHERE round_id = $5
         AND status = 'served'
       RETURNING *`,
      [JSON.stringify(body.answers), score, payoutStroops.toString(), now, roundId],
    );

    if (locked.rows.length === 0) {
      return reply.code(409).send({ error: 'Round has already been scored' });
    }

    await settlement.enqueueResolve(roundId, score);

    if (row.category === 'daily') {
      await db.query(
        `INSERT INTO daily_scores (date_utc, player, round_id, score, payout_stroops, submitted_at)
         VALUES ($1, $2, $3, $4, $5, $6)
         ON CONFLICT (date_utc, player) DO NOTHING`,
        [getUtcDateString(now), player, roundId, score, payoutStroops.toString(), now],
      );
    }

    const result = await settlement.processRound(roundId);
    const updatedRes = await db.query<RoundSessionRow>(
      'SELECT * FROM round_sessions WHERE round_id = $1',
      [roundId],
    );
    const finalRow = updatedRes.rows[0]!;
    const reveal = buildRevealIfConfirmed(finalRow);

    return {
      roundId,
      score,
      total: QUESTIONS_PER_ROUND,
      won: payoutStroops > 0n,
      payoutStroops: finalRow.payout_stroops ?? payoutStroops.toString(),
      settlementStatus:
        finalRow.status === 'resolved'
          ? 'confirmed'
          : finalRow.status === 'expired'
            ? 'expired'
            : 'pending',
      resolveTxHash: finalRow.resolve_tx_hash,
      commitmentHash: finalRow.commitment_hash,
      settlementError: result.status === 'pending' ? (result.error ?? null) : null,
      reveal,
    };
  });

  // --- Staked Gameplay: GET /api/round-status/:roundId ---
  app.get('/api/round-status/:roundId', async (req, reply) => {
    const player = requireSession(req, reply);
    if (!player) return;

    const params = req.params as { roundId?: string };
    const roundId = normalizeRoundId(params.roundId);
    if (!roundId) {
      return reply.code(400).send({ error: 'Valid positive integer roundId is required' });
    }

    const res = await db.query<RoundSessionRow>(
      'SELECT * FROM round_sessions WHERE round_id = $1',
      [roundId],
    );
    const row = res.rows[0];
    if (!row) {
      return reply.code(404).send({ error: 'Round session not found' });
    }
    if (row.player !== player) {
      return reply.code(403).send({ error: 'Round belongs to another player' });
    }

    return {
      roundId: row.round_id,
      category: row.category,
      status: row.status,
      stakeStroops: row.stake_stroops,
      score: row.score,
      payoutStroops: row.payout_stroops,
      timedOutUnsubmitted: Boolean(row.timed_out_unsubmitted),
      commitmentHash: row.commitment_hash,
      commitTxHash: row.commit_tx_hash,
      resolveTxHash: row.resolve_tx_hash,
      submissionDeadline:
        row.submission_deadline !== null ? Number(row.submission_deadline) : null,
      resolveConfirmedAt:
        row.resolve_confirmed_at !== null ? Number(row.resolve_confirmed_at) : null,
      reveal: buildRevealIfConfirmed(row),
    };
  });

  // --- Public Post-Resolve Reveal: GET /api/rounds/:roundId/reveal ---
  app.get('/api/rounds/:roundId/reveal', async (req, reply) => {
    const params = req.params as { roundId?: string };
    const roundId = normalizeRoundId(params.roundId);
    if (!roundId) {
      return reply.code(400).send({ error: 'Valid positive integer roundId is required' });
    }

    const res = await db.query<RoundSessionRow>(
      'SELECT * FROM round_sessions WHERE round_id = $1',
      [roundId],
    );
    const row = res.rows[0];
    if (!row) {
      return reply.code(404).send({ error: 'Round session not found' });
    }

    const reveal = buildRevealIfConfirmed(row);
    if (!reveal) {
      return reply.code(409).send({
        error: 'Reveal is unavailable until on-chain resolve is confirmed',
        status: row.status,
      });
    }

    return {
      ...reveal,
      commitTxHash: row.commit_tx_hash,
      resolveTxHash: row.resolve_tx_hash,
      score: row.score,
      payoutStroops: row.payout_stroops,
    };
  });

  // --- Practice Mode (no wallet required) ---
  app.get('/api/practice-questions', async (req, reply) => {
    const query = req.query as { category?: unknown };
    const category =
      query.category === undefined || query.category === ''
        ? 'General Knowledge'
        : isValidCategory(query.category)
          ? query.category
          : null;

    if (!category) {
      return reply.code(400).send({
        error: 'Invalid category; expected Mathematics, Geography, History, or General Knowledge',
      });
    }

    const now = nowSec();
    const selected = selectRoundQuestions(questionBank, category, now);
    const sessionId = randomBytes(16).toString('hex');
    const publicQuestions = selected.map(toPublicQuestion);
    const correctAnswers = selected.map((q) => q.answerIndex);

    await db.query(
      `INSERT INTO practice_sessions (session_id, category, questions_json, answers_json, created_at, completed_at)
       VALUES ($1, $2, $3, $4, $5, NULL)`,
      [sessionId, category, JSON.stringify(publicQuestions), JSON.stringify(correctAnswers), now],
    );

    return {
      sessionId,
      category,
      questions: publicQuestions,
    };
  });

  app.post('/api/verify-practice', async (req, reply) => {
    const body = (req.body ?? {}) as { sessionId?: unknown; answers?: unknown };
    if (typeof body.sessionId !== 'string' || body.sessionId.trim().length < 16) {
      return reply.code(400).send({ error: 'Valid sessionId is required' });
    }
    if (!Array.isArray(body.answers) || body.answers.length !== QUESTIONS_PER_ROUND) {
      return reply
        .code(400)
        .send({ error: `answers must be an array of ${QUESTIONS_PER_ROUND} selections` });
    }

    const res = await db.query<{
      session_id: string;
      answers_json: string;
      completed_at: string | number | null;
    }>('SELECT session_id, answers_json, completed_at FROM practice_sessions WHERE session_id = $1', [
      body.sessionId.trim(),
    ]);

    const row = res.rows[0];
    if (!row) {
      return reply.code(404).send({ error: 'Practice session not found' });
    }
    if (row.completed_at !== null) {
      return reply.code(409).send({ error: 'Practice session already scored' });
    }

    const now = nowSec();
    const updated = await db.query<{ session_id: string }>(
      `UPDATE practice_sessions
       SET completed_at = $1
       WHERE session_id = $2 AND completed_at IS NULL
       RETURNING session_id`,
      [now, row.session_id],
    );
    if (updated.rows.length === 0) {
      return reply.code(409).send({ error: 'Practice session already scored' });
    }

    const correctAnswers = JSON.parse(row.answers_json) as number[];
    const score = scoreAnswers(correctAnswers, body.answers);

    return {
      sessionId: row.session_id,
      score,
      total: QUESTIONS_PER_ROUND,
      correctAnswers,
    };
  });

  // --- Daily Challenge & Leaderboard ---
  app.get('/api/daily-challenge', async () => {
    const dateUtc = getUtcDateString(nowSec());
    const top = await db.query<{
      player: string;
      round_id: string;
      score: number;
      payout_stroops: string;
      submitted_at: string | number;
    }>(
      `SELECT player, round_id, score, payout_stroops, submitted_at
       FROM daily_scores
       WHERE date_utc = $1
       ORDER BY score DESC, submitted_at ASC
       LIMIT 25`,
      [dateUtc],
    );

    return {
      dateUtc,
      questionCount: QUESTIONS_PER_ROUND,
      entries: top.rows.map((r, idx) => ({
        rank: idx + 1,
        player: r.player,
        roundId: r.round_id,
        score: r.score,
        payoutStroops: r.payout_stroops,
        submittedAt: Number(r.submitted_at),
      })),
    };
  });

  app.get('/api/leaderboard', async (req) => {
    const query = req.query as { mode?: string; date?: string };
    const mode = query.mode === 'daily' ? 'daily' : 'all';

    if (mode === 'daily') {
      const dateUtc =
        typeof query.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(query.date)
          ? query.date
          : getUtcDateString(nowSec());

      const rows = await db.query<{
        player: string;
        round_id: string;
        score: number;
        payout_stroops: string;
        submitted_at: string | number;
      }>(
        `SELECT player, round_id, score, payout_stroops, submitted_at
         FROM daily_scores
         WHERE date_utc = $1
         ORDER BY score DESC, submitted_at ASC
         LIMIT 50`,
        [dateUtc],
      );

      return {
        mode: 'daily',
        dateUtc,
        entries: rows.rows.map((r, idx) => ({
          rank: idx + 1,
          player: r.player,
          roundId: r.round_id,
          score: r.score,
          payoutStroops: r.payout_stroops,
          submittedAt: Number(r.submitted_at),
        })),
      };
    }

    const rows = await db.query<{
      player: string;
      rounds_played: string | number;
      best_score: string | number;
      total_won_stroops: string | number;
    }>(
      `SELECT
         player,
         COUNT(*) AS rounds_played,
         MAX(score) AS best_score,
         COALESCE(SUM(CAST(payout_stroops AS BIGINT)), 0) AS total_won_stroops
       FROM round_sessions
       WHERE status = 'resolved'
       GROUP BY player
       ORDER BY total_won_stroops DESC, best_score DESC
       LIMIT 50`,
    );

    return {
      mode: 'all',
      entries: rows.rows.map((r, idx) => ({
        rank: idx + 1,
        player: r.player,
        roundsPlayed: Number(r.rounds_played),
        bestScore: Number(r.best_score ?? 0),
        totalWonStroops: String(r.total_won_stroops ?? '0'),
      })),
    };
  });

  // --- Player Profile ---
  app.get('/api/profile/:address', async (req, reply) => {
    const params = req.params as { address?: string };
    if (!isValidStellarAddress(params.address)) {
      return reply.code(400).send({ error: 'Valid Stellar public key (G...) is required' });
    }

    // Aggregate lifetime stats across ALL rounds for this wallet (not capped by LIMIT 50
    // and completely independent of whether resolved payouts have already been withdrawn).
    const statsRes = await db.query<{
      total_rounds: string | number;
      resolved_rounds: string | number;
      wins: string | number;
      total_staked_stroops: string | number;
      total_won_stroops: string | number;
    }>(
      `SELECT
         COUNT(*) AS total_rounds,
         SUM(CASE WHEN status = 'resolved' THEN 1 ELSE 0 END) AS resolved_rounds,
         SUM(
           CASE
             WHEN status = 'resolved'
              AND CAST(COALESCE(NULLIF(payout_stroops, ''), '0') AS BIGINT) > 0
             THEN 1
             ELSE 0
           END
         ) AS wins,
         COALESCE(SUM(CAST(COALESCE(NULLIF(stake_stroops, ''), '0') AS BIGINT)), 0) AS total_staked_stroops,
         COALESCE(
           SUM(
             CASE
               WHEN status = 'resolved'
               THEN CAST(COALESCE(NULLIF(payout_stroops, ''), '0') AS BIGINT)
               ELSE 0
             END
           ),
           0
         ) AS total_won_stroops
       FROM round_sessions
       WHERE player = $1`,
      [params.address],
    );

    const roundsRes = await db.query<RoundSessionRow>(
      `SELECT * FROM round_sessions
       WHERE player = $1
       ORDER BY created_at DESC
       LIMIT 50`,
      [params.address],
    );

    const rounds = roundsRes.rows.map((row) => ({
      roundId: row.round_id,
      category: row.category,
      status: row.status,
      stakeStroops: row.stake_stroops,
      score: row.score,
      payoutStroops: row.payout_stroops,
      commitmentHash: row.commitment_hash,
      commitTxHash: row.commit_tx_hash,
      resolveTxHash: row.resolve_tx_hash,
      createdAt: Number(row.created_at),
      reveal: buildRevealIfConfirmed(row),
    }));

    const agg = statsRes.rows[0];
    const totalRounds = Number(agg?.total_rounds ?? 0);
    const resolvedRounds = Number(agg?.resolved_rounds ?? 0);
    const wins = Number(agg?.wins ?? 0);
    const totalStakedStroops = String(agg?.total_staked_stroops ?? '0');
    const totalWonStroops = String(agg?.total_won_stroops ?? '0');

    let owedStroops: string | null;
    try {
      owedStroops = (await chain.getOwed(params.address, config.xlmSacId)).toString();
    } catch {
      owedStroops = null;
    }

    return {
      address: params.address,
      asset: 'XLM',
      stats: {
        totalRounds,
        resolvedRounds,
        wins,
        totalStakedStroops,
        totalWonStroops,
        owedStroops,
      },
      rounds,
    };
  });

  if (options.startSweeper ?? true) {
    await settlement.start();
  }

  return {
    app,
    config,
    db,
    chain,
    questionBank,
    settlement,
    async close() {
      settlement.stop();
      await app.close();
      if (ownsDb) {
        await db.close();
      }
    },
  };
}
