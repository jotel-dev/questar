import { CONTRACT_TIMEOUT_SECONDS } from './config.js';
import type { Database } from './db.js';
import { computePayoutStroops } from './questions.js';
import type { ChainClient } from './soroban.js';

export type ClockFn = () => number;

export interface ProcessRoundResult {
  roundId: string;
  status: 'confirmed' | 'pending' | 'expired' | 'not_found' | 'busy';
  txHash?: string | null;
  payoutStroops?: string;
  error?: string;
}

export interface SweepReport {
  expiredServedCount: number;
  processedJobs: ProcessRoundResult[];
}

export interface SettlementLogger {
  info(msg: string, meta?: Record<string, unknown>): void;
  warn(msg: string, meta?: Record<string, unknown>): void;
  error(msg: string, meta?: Record<string, unknown>): void;
}

const noopLogger: SettlementLogger = {
  info: () => {},
  warn: () => {},
  error: () => {},
};

export class SettlementService {
  private timer: NodeJS.Timeout | null = null;
  private sweeping = false;

  constructor(
    private readonly db: Database,
    private readonly chain: ChainClient,
    private readonly nowSec: ClockFn,
    private readonly intervalMs: number,
    private readonly logger: SettlementLogger = noopLogger,
  ) {}

  /**
   * Resets any `in_progress` settlement jobs left behind by an abrupt process crash or restart
   * back to `pending` so they can safely inspect on-chain state and retry.
   */
  async recoverInProgressJobs(): Promise<number> {
    const now = this.nowSec();
    const res = await this.db.query<{ round_id: string }>(
      `UPDATE settlement_jobs
       SET status = 'pending', next_retry_at = $1, updated_at = $1
       WHERE status = 'in_progress'
       RETURNING round_id`,
      [now],
    );
    if (res.rows.length > 0) {
      this.logger.warn('Recovered interrupted settlement jobs after restart', {
        count: res.rows.length,
        roundIds: res.rows.map((r) => r.round_id),
      });
    }
    return res.rows.length;
  }

  async enqueueResolve(roundId: string, score: number): Promise<void> {
    const now = this.nowSec();
    await this.db.query(
      `INSERT INTO settlement_jobs (round_id, score, status, attempts, next_retry_at, last_error, tx_hash, created_at, updated_at)
       VALUES ($1, $2, 'pending', 0, $3, NULL, NULL, $3, $3)
       ON CONFLICT (round_id) DO NOTHING`,
      [roundId, score, now],
    );
  }

  /**
   * Marks served rounds whose submission deadline has passed as `score = 0` (`resolving`)
   * and queues them for on-chain `resolve(roundId, 0)`.
   *
   * Rounds that were never served (`status = 'committing'` or absent from DB) are NEVER touched,
   * preserving the player's 7,200-second on-chain `claim_timeout` refund path.
   */
  async sweepUnsubmittedServedRounds(): Promise<string[]> {
    const now = this.nowSec();
    const due = await this.db.query<{ round_id: string }>(
      `SELECT round_id
       FROM round_sessions
       WHERE status = 'served'
         AND submission_deadline IS NOT NULL
         AND submission_deadline <= $1
       ORDER BY submission_deadline ASC`,
      [now],
    );

    const sweptIds: string[] = [];
    for (const row of due.rows) {
      const updated = await this.db.query<{ round_id: string }>(
        `UPDATE round_sessions
         SET status = 'resolving',
             score = 0,
             payout_stroops = '0',
             timed_out_unsubmitted = TRUE,
             updated_at = $1
         WHERE round_id = $2
           AND status = 'served'
         RETURNING round_id`,
        [now, row.round_id],
      );
      if (updated.rows.length > 0) {
        await this.enqueueResolve(row.round_id, 0);
        sweptIds.push(row.round_id);
      }
    }

    return sweptIds;
  }

  private async markConfirmed(
    roundId: string,
    score: number,
    payoutStroops: string,
    txHash: string | null,
  ): Promise<void> {
    const now = this.nowSec();
    await this.db.query(
      `UPDATE round_sessions
       SET status = 'resolved',
           score = $1,
           payout_stroops = $2,
           resolve_tx_hash = COALESCE($3, resolve_tx_hash),
           resolve_confirmed_at = COALESCE(resolve_confirmed_at, $4),
           updated_at = $4
       WHERE round_id = $5`,
      [score, payoutStroops, txHash, now, roundId],
    );
    await this.db.query(
      `UPDATE settlement_jobs
       SET status = 'confirmed',
           tx_hash = COALESCE($1, tx_hash),
           last_error = NULL,
           updated_at = $2
       WHERE round_id = $3`,
      [txHash, now, roundId],
    );
  }

  private async markExpired(roundId: string, reason: string): Promise<void> {
    const now = this.nowSec();
    await this.db.query(
      `UPDATE round_sessions
       SET status = 'expired',
           updated_at = $1
       WHERE round_id = $2
         AND status <> 'resolved'`,
      [now, roundId],
    );
    await this.db.query(
      `UPDATE settlement_jobs
       SET status = 'expired',
           last_error = $1,
           updated_at = $2
       WHERE round_id = $3`,
      [reason, now, roundId],
    );
  }

  private async scheduleRetry(roundId: string, prevAttempts: number, errMsg: string): Promise<void> {
    const now = this.nowSec();
    const attempts = prevAttempts + 1;
    const backoffSeconds = Math.min(5 * 2 ** Math.min(attempts - 1, 6), 300);
    await this.db.query(
      `UPDATE settlement_jobs
       SET status = 'pending',
           attempts = $1,
           next_retry_at = $2,
           last_error = $3,
           updated_at = $4
       WHERE round_id = $5`,
      [attempts, now + backoffSeconds, errMsg, now, roundId],
    );
  }

  /**
   * Attempts to settle a single queued round on-chain.
   *
   * Safe across process restarts and timed-out RPC calls:
   * - Always checks on-chain `getRound(roundId)` first; if already `Resolved`, reconciles DB cleanly
   *   and unlocks post-resolve reveal without sending a duplicate transaction.
   * - If `resolveRound` errors (e.g. RPC timeout or race), re-checks on-chain state before
   *   scheduling exponential backoff retries.
   */
  async processRound(roundId: string): Promise<ProcessRoundResult> {
    const now = this.nowSec();
    const claimed = await this.db.query<{
      round_id: string;
      score: number;
      attempts: number;
      tx_hash: string | null;
    }>(
      `UPDATE settlement_jobs
       SET status = 'in_progress', updated_at = $1
       WHERE round_id = $2
         AND status = 'pending'
       RETURNING round_id, score, attempts, tx_hash`,
      [now, roundId],
    );

    const job = claimed.rows[0];
    if (!job) {
      const existing = await this.db.query<{
        status: string;
        tx_hash: string | null;
      }>('SELECT status, tx_hash FROM settlement_jobs WHERE round_id = $1', [roundId]);
      const row = existing.rows[0];
      if (!row) return { roundId, status: 'not_found' };
      if (row.status === 'confirmed') {
        return { roundId, status: 'confirmed', txHash: row.tx_hash };
      }
      if (row.status === 'expired') {
        return { roundId, status: 'expired' };
      }
      return { roundId, status: 'busy' };
    }

    try {
      const onChain = await this.chain.getRound(roundId);
      if (!onChain) {
        const msg = `Round ${roundId} not found on-chain during settlement`;
        await this.scheduleRetry(roundId, job.attempts, msg);
        return { roundId, status: 'pending', error: msg };
      }

      if (onChain.status === 'Resolved') {
        await this.markConfirmed(roundId, onChain.score, onChain.payout.toString(), job.tx_hash);
        return {
          roundId,
          status: 'confirmed',
          txHash: job.tx_hash,
          payoutStroops: onChain.payout.toString(),
        };
      }

      if (
        onChain.status === 'TimedOut' ||
        this.nowSec() >= onChain.createdAt + CONTRACT_TIMEOUT_SECONDS
      ) {
        await this.markExpired(
          roundId,
          onChain.status === 'TimedOut'
            ? 'Round timed out and refunded on-chain'
            : 'Reached 7,200-second on-chain contract timeout before resolve',
        );
        return { roundId, status: 'expired' };
      }

      const { txHash, payout } = await this.chain.resolveRound(roundId, job.score);
      const expectedPayout = computePayoutStroops(onChain.stake, job.score);
      const authoritativePayout = payout === 0n && expectedPayout > 0n ? expectedPayout : payout;
      await this.markConfirmed(roundId, job.score, authoritativePayout.toString(), txHash);
      return {
        roundId,
        status: 'confirmed',
        txHash,
        payoutStroops: authoritativePayout.toString(),
      };
    } catch (err) {
      const errMsg = err instanceof Error ? err.message : String(err);

      // Post-failure reconciliation: if the RPC timed out or returned RoundAlreadyClosed
      // because an earlier broadcast landed on-chain, recover immediately without failing.
      try {
        const recheck = await this.chain.getRound(roundId);
        if (recheck?.status === 'Resolved') {
          await this.markConfirmed(roundId, recheck.score, recheck.payout.toString(), job.tx_hash);
          return {
            roundId,
            status: 'confirmed',
            txHash: job.tx_hash,
            payoutStroops: recheck.payout.toString(),
          };
        }
        if (
          recheck &&
          (recheck.status === 'TimedOut' ||
            this.nowSec() >= recheck.createdAt + CONTRACT_TIMEOUT_SECONDS)
        ) {
          await this.markExpired(roundId, 'Round reached 7,200-second contract timeout');
          return { roundId, status: 'expired' };
        }
      } catch {
        // Ignore secondary RPC failure and fall through to scheduled retry.
      }

      await this.scheduleRetry(roundId, job.attempts, errMsg);
      this.logger.warn('Settlement attempt failed; scheduled retry', {
        roundId,
        attempts: job.attempts + 1,
        error: errMsg,
      });
      return { roundId, status: 'pending', error: errMsg };
    }
  }

  async runSweepOnce(): Promise<SweepReport> {
    if (this.sweeping) {
      return { expiredServedCount: 0, processedJobs: [] };
    }
    this.sweeping = true;
    try {
      const sweptIds = await this.sweepUnsubmittedServedRounds();
      const now = this.nowSec();
      const dueJobs = await this.db.query<{ round_id: string }>(
        `SELECT round_id
         FROM settlement_jobs
         WHERE status = 'pending'
           AND next_retry_at <= $1
         ORDER BY next_retry_at ASC, created_at ASC`,
        [now],
      );

      const processedJobs: ProcessRoundResult[] = [];
      for (const row of dueJobs.rows) {
        processedJobs.push(await this.processRound(row.round_id));
      }

      return {
        expiredServedCount: sweptIds.length,
        processedJobs,
      };
    } finally {
      this.sweeping = false;
    }
  }

  async start(): Promise<void> {
    await this.recoverInProgressJobs();
    if (this.timer) return;
    this.timer = setInterval(() => {
      void this.runSweepOnce().catch((err) => {
        this.logger.error('Sweeper tick failed', {
          error: err instanceof Error ? err.message : String(err),
        });
      });
    }, this.intervalMs);
    this.timer.unref();
  }

  stop(): void {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }
}
