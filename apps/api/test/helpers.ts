import { Keypair } from '@stellar/stellar-sdk';
import type { FastifyInstance } from 'fastify';
import { signSep53Message } from '../src/auth.js';
import { CONTRACT_TIMEOUT_SECONDS, DEFAULT_XLM_SAC_ID } from '../src/config.js';
import { computePayoutStroops } from '../src/questions.js';
import type { ChainClient, OnChainRound } from '../src/soroban.js';

export class TestClock {
  private currentSec: number;

  constructor(initialSec = 1_765_900_000) {
    this.currentSec = initialSec;
  }

  now = (): number => this.currentSec;

  advance(seconds: number): void {
    this.currentSec += seconds;
  }
}

export class InMemoryChainClient implements ChainClient {
  private nextId = 1n;
  private txCounter = 0;
  readonly rounds = new Map<string, OnChainRound>();
  readonly commitments = new Map<string, string>();
  readonly owed = new Map<string, bigint>();

  commitCallCount = 0;
  resolveCallCount = 0;

  // Programmable fault injectors for restart & timeout recovery tests
  failNextCommitWithoutLanding = false;
  failNextCommitAfterLanding = false;
  failNextResolveCount = 0;
  failNextResolveAfterLanding = false;
  /** Armed automatically after a simulated commit timeout when enabled, forcing recovery on retry/restart. */
  hidePostErrCommitRecheckOnTimeout = false;
  private commitRecheckArmed = false;
  /** Armed automatically after a simulated resolve timeout when enabled, forcing recovery on retry/restart. */
  hidePostErrResolveRecheckOnTimeout = false;
  private resolveRecheckArmed = false;

  constructor(private readonly clock: TestClock) {}

  stakeRound(params: {
    player: string;
    token?: string;
    stake?: bigint;
    createdAt?: number;
  }): OnChainRound {
    const id = String(this.nextId);
    this.nextId += 1n;
    const stake = params.stake ?? 20_000_000n; // 2 XLM
    const round: OnChainRound = {
      id,
      player: params.player,
      token: params.token ?? DEFAULT_XLM_SAC_ID,
      stake,
      maxPayout: stake * 2n,
      createdAt: params.createdAt ?? this.clock.now(),
      status: 'Open',
      score: 0,
      payout: 0n,
      resolvedAt: 0,
    };
    this.rounds.set(id, round);
    return round;
  }

  claimTimeout(roundId: string, player: string): bigint {
    const round = this.rounds.get(roundId);
    if (!round) throw new Error('RoundNotFound');
    if (round.player !== player) throw new Error('Unauthorized');
    if (round.status !== 'Open') throw new Error('RoundAlreadyClosed');
    if (this.clock.now() < round.createdAt + CONTRACT_TIMEOUT_SECONDS) {
      throw new Error('TimeoutNotReached');
    }
    round.status = 'TimedOut';
    round.resolvedAt = this.clock.now();
    return round.stake;
  }

  async getRound(roundId: string): Promise<OnChainRound | null> {
    if (this.resolveRecheckArmed) {
      this.resolveRecheckArmed = false;
      throw new Error('Simulated RPC unavailable during recheck');
    }
    const r = this.rounds.get(roundId);
    return r ? { ...r } : null;
  }

  async getCommitment(roundId: string): Promise<string | null> {
    if (this.commitRecheckArmed) {
      this.commitRecheckArmed = false;
      throw new Error('Simulated RPC unavailable during commitment recheck');
    }
    return this.commitments.get(roundId) ?? null;
  }

  async getOwed(player: string, token: string): Promise<bigint> {
    return this.owed.get(`${player}:${token}`) ?? 0n;
  }

  withdraw(player: string, token: string = DEFAULT_XLM_SAC_ID): bigint {
    const key = `${player}:${token}`;
    const amount = this.owed.get(key) ?? 0n;
    if (amount <= 0n) throw new Error('NothingToWithdraw');
    this.owed.set(key, 0n);
    return amount;
  }

  async commitRound(roundId: string, hashHex: string): Promise<{ txHash: string }> {
    this.commitCallCount += 1;

    if (this.failNextCommitWithoutLanding) {
      this.failNextCommitWithoutLanding = false;
      throw new Error('Simulated RPC failure before commit_round landed');
    }

    const round = this.rounds.get(roundId);
    if (!round) throw new Error('RoundNotFound');
    if (round.status !== 'Open') throw new Error('RoundAlreadyClosed');
    if (this.clock.now() >= round.createdAt + CONTRACT_TIMEOUT_SECONDS) {
      throw new Error('RoundExpired');
    }
    if (this.commitments.has(roundId)) {
      throw new Error('RoundAlreadyCommitted');
    }

    this.commitments.set(roundId, hashHex);
    this.txCounter += 1;
    const txHash = `commit_tx_${this.txCounter.toString().padStart(4, '0')}`;

    if (this.failNextCommitAfterLanding) {
      this.failNextCommitAfterLanding = false;
      if (this.hidePostErrCommitRecheckOnTimeout) {
        this.hidePostErrCommitRecheckOnTimeout = false;
        this.commitRecheckArmed = true;
      }
      throw new Error(`Timed out waiting for Soroban tx confirmation (${txHash})`);
    }

    return { txHash };
  }

  async resolveRound(roundId: string, score: number): Promise<{ txHash: string; payout: bigint }> {
    this.resolveCallCount += 1;

    if (this.failNextResolveCount > 0) {
      this.failNextResolveCount -= 1;
      throw new Error('Simulated transient RPC failure during resolve');
    }

    const round = this.rounds.get(roundId);
    if (!round) throw new Error('RoundNotFound');
    if (round.status !== 'Open') throw new Error('RoundAlreadyClosed');
    if (this.clock.now() >= round.createdAt + CONTRACT_TIMEOUT_SECONDS) {
      throw new Error('RoundExpired');
    }
    if (!this.commitments.has(roundId)) {
      throw new Error('RoundNotCommitted');
    }

    const payout = computePayoutStroops(round.stake, score);
    round.status = 'Resolved';
    round.score = score;
    round.payout = payout;
    round.resolvedAt = this.clock.now();

    if (payout > 0n) {
      const key = `${round.player}:${round.token}`;
      this.owed.set(key, (this.owed.get(key) ?? 0n) + payout);
    }

    this.txCounter += 1;
    const txHash = `resolve_tx_${this.txCounter.toString().padStart(4, '0')}`;

    if (this.failNextResolveAfterLanding) {
      this.failNextResolveAfterLanding = false;
      if (this.hidePostErrResolveRecheckOnTimeout) {
        this.hidePostErrResolveRecheckOnTimeout = false;
        this.resolveRecheckArmed = true;
      }
      throw new Error(`Timed out waiting for Soroban resolve confirmation (${txHash})`);
    }

    return { txHash, payout };
  }
}

export async function authenticatePlayer(
  app: FastifyInstance,
  keypair: Keypair,
): Promise<{ token: string; address: string; expiresAt: number }> {
  const address = keypair.publicKey();
  const chRes = await app.inject({
    method: 'GET',
    url: `/api/challenge?address=${encodeURIComponent(address)}`,
  });
  if (chRes.statusCode !== 200) {
    throw new Error(`Challenge failed (${chRes.statusCode}): ${chRes.body}`);
  }
  const ch = chRes.json() as { nonce: string; message: string };
  const signature = signSep53Message(keypair, ch.message);

  const sessRes = await app.inject({
    method: 'POST',
    url: '/api/session',
    payload: { address, nonce: ch.nonce, signature },
  });
  if (sessRes.statusCode !== 200) {
    throw new Error(`Session failed (${sessRes.statusCode}): ${sessRes.body}`);
  }
  return sessRes.json() as { token: string; address: string; expiresAt: number };
}
