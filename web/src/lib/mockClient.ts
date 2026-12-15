import {
  bytesEqual,
  computeAnswerCommit,
  encodeAnswerKey,
} from './crypto';
import { QuestarContractError } from './errors';
import type { QuestarClient } from './client';
import type {
  AnswerReveal,
  ClaimParams,
  ClaimResult,
  CreateQuestParams,
  CreateQuestResult,
  Quest,
  QuestMetadata,
  ReclaimParams,
  ReclaimResult,
  RevealParams,
  RevealResult,
  Submission,
  SubmitResultParams,
  TokenAccounting,
  TriviaQuestion,
  VerifySubmissionParams,
  VerifySubmissionResult,
} from '../types/questar';
import {
  DEFAULT_SPONSOR_ADDRESS,
  DEFAULT_VERIFIER_ADDRESS,
  SEED_QUESTS,
} from '../data/sampleQuests';

const MAX_I128 = (1n << 127n) - 1n;

/**
 * In-memory `QuestarClient` faithfully mirroring the Rust Soroban contract's
 * state transitions, FCFS reservation rules, commit-reveal verification, and
 * donation-safe solvency invariant.
 */
export class MockQuestarClient implements QuestarClient {
  public readonly isMock = true;
  private nextQuestId = 1n;
  private clockOffsetSeconds = 0n;
  private quests = new Map<bigint, Quest>();
  private submissions = new Map<string, Submission>();
  private reveals = new Map<bigint, AnswerReveal>();
  private accounting = new Map<string, TokenAccounting>();
  private contractBalances = new Map<string, bigint>();
  private walletBalances = new Map<string, bigint>();
  private metadata = new Map<bigint, QuestMetadata>();

  private submissionKey(questId: bigint, player: string): string {
    return `${questId.toString()}:${player}`;
  }

  private walletBalanceKey(token: string, owner: string): string {
    return `${token}:${owner}`;
  }

  getNow(): bigint {
    return BigInt(Math.floor(Date.now() / 1000)) + this.clockOffsetSeconds;
  }

  /** Mock-only helper to fast-forward time for testing post-deadline Reveal & Reclaim. */
  advanceTime(seconds: bigint): void {
    this.clockOffsetSeconds += seconds;
  }

  getContractBalance(token: string): bigint {
    return this.contractBalances.get(token) ?? 0n;
  }

  getWalletBalance(token: string, owner: string): bigint {
    return this.walletBalances.get(this.walletBalanceKey(token, owner)) ?? 0n;
  }

  mintMockTokens(token: string, owner: string, amount: bigint): void {
    const key = this.walletBalanceKey(token, owner);
    this.walletBalances.set(key, (this.walletBalances.get(key) ?? 0n) + amount);
  }

  setQuestMetadata(meta: QuestMetadata): void {
    this.metadata.set(meta.questId, meta);
  }

  getQuestMetadata(questId: bigint): QuestMetadata | null {
    return this.metadata.get(questId) ?? null;
  }

  /**
   * Returns ONLY public trivia questions for `questId` (never the answer key or salt),
   * mirroring `GET /api/quests/:id/questions`.
   */
  async getQuestQuestions(questId: bigint): Promise<TriviaQuestion[]> {
    const meta = this.metadata.get(questId);
    if (!meta) return [];
    return meta.questions.map((q) => ({
      id: q.id,
      prompt: q.prompt,
      options: [...q.options] as [string, string, string, string],
    }));
  }

  async submitAnswersAndVerify(
    params: VerifySubmissionParams,
  ): Promise<VerifySubmissionResult> {
    const quest = this.quests.get(params.questId);
    if (!quest) {
      throw new QuestarContractError('QuestNotFound');
    }
    const meta = this.metadata.get(params.questId);
    const answerKey = meta?.localAnswerKey ?? [];
    if (answerKey.length === 0) {
      throw new Error('No answer key registered for this mock quest.');
    }
    if (params.answers.length !== answerKey.length) {
      throw new Error(
        `Expected ${answerKey.length} answers, received ${params.answers.length}.`,
      );
    }

    let correct = 0;
    for (let i = 0; i < answerKey.length; i += 1) {
      if (
        params.answers[i].trim().toUpperCase() ===
        answerKey[i].trim().toUpperCase()
      ) {
        correct += 1;
      }
    }
    const score = Math.round((correct / answerKey.length) * 100);

    await this.submitResult({
      questId: params.questId,
      player: params.player,
      score,
      caller: quest.verifier,
    });

    const sub = await this.getSubmission(params.questId, params.player);
    return {
      score,
      passed: score >= quest.passThreshold,
      reserved: sub?.reserved ?? false,
      txHash: null,
    };
  }

  private assertSolvencyInvariant(token: string): void {
    const acc = this.accounting.get(token) ?? {
      totalRemainingPools: 0n,
      totalUnclaimedOwed: 0n,
    };
    const expected = acc.totalRemainingPools + acc.totalUnclaimedOwed;
    const actual = this.getContractBalance(token);
    if (actual < expected) {
      throw new QuestarContractError('InvariantViolation');
    }
  }

  async createQuest(params: CreateQuestParams): Promise<CreateQuestResult> {
    if (params.rewardPerPass <= 0n) {
      throw new QuestarContractError('InvalidReward');
    }
    if (params.maxWinners <= 0 || !Number.isInteger(params.maxWinners)) {
      throw new QuestarContractError('InvalidMaxWinners');
    }
    if (params.passThreshold <= 0 || !Number.isInteger(params.passThreshold)) {
      throw new QuestarContractError('InvalidPassThreshold');
    }
    if (params.deadline <= this.getNow()) {
      throw new QuestarContractError('InvalidDeadline');
    }
    if (params.answerCommit.length !== 32) {
      throw new QuestarContractError('InvalidReveal', 'answerCommit must be 32 bytes');
    }

    const totalPool = params.rewardPerPass * BigInt(params.maxWinners);
    if (totalPool > MAX_I128) {
      throw new QuestarContractError('ArithmeticOverflow');
    }

    // Ensure sponsor has sufficient mock balance (top up automatically in demo mode if needed).
    const sponsorKey = this.walletBalanceKey(params.token, params.sponsor);
    const sponsorBal = this.walletBalances.get(sponsorKey) ?? 0n;
    if (sponsorBal < totalPool) {
      this.walletBalances.set(sponsorKey, totalPool * 4n);
    }

    const balBefore = this.getContractBalance(params.token);
    this.walletBalances.set(
      sponsorKey,
      (this.walletBalances.get(sponsorKey) ?? 0n) - totalPool,
    );
    this.contractBalances.set(params.token, balBefore + totalPool);
    const balAfter = this.getContractBalance(params.token);

    if (balAfter - balBefore !== totalPool) {
      throw new QuestarContractError('InvariantViolation');
    }

    const questId = this.nextQuestId;
    this.nextQuestId += 1n;

    const quest: Quest = {
      id: questId,
      sponsor: params.sponsor,
      token: params.token,
      rewardPerPass: params.rewardPerPass,
      maxWinners: params.maxWinners,
      passThreshold: params.passThreshold,
      answerCommit: new Uint8Array(params.answerCommit),
      deadline: params.deadline,
      verifier: params.verifier,
      winnersClaimed: 0,
      winnersReserved: 0,
      remainingPool: totalPool,
      unclaimedOwed: 0n,
      revealed: false,
      reclaimed: false,
    };

    const acc = this.accounting.get(params.token) ?? {
      totalRemainingPools: 0n,
      totalUnclaimedOwed: 0n,
    };
    const nextAcc: TokenAccounting = {
      totalRemainingPools: acc.totalRemainingPools + totalPool,
      totalUnclaimedOwed: acc.totalUnclaimedOwed,
    };

    this.quests.set(questId, quest);
    this.accounting.set(params.token, nextAcc);
    this.assertSolvencyInvariant(params.token);

    return { questId, txHash: null };
  }

  async submitResult(
    params: SubmitResultParams,
  ): Promise<{ txHash: string | null }> {
    const quest = this.quests.get(params.questId);
    if (!quest) {
      throw new QuestarContractError('QuestNotFound');
    }
    if (params.caller && params.caller !== quest.verifier) {
      throw new Error('Unauthorized: only the quest verifier may submit results.');
    }
    if (this.getNow() >= quest.deadline) {
      throw new QuestarContractError('DeadlinePassed');
    }

    const subKey = this.submissionKey(params.questId, params.player);
    if (this.submissions.has(subKey)) {
      throw new QuestarContractError('AlreadySubmitted');
    }

    const passed = params.score >= quest.passThreshold;
    const reserved = passed && quest.winnersReserved < quest.maxWinners;

    this.submissions.set(subKey, {
      score: params.score,
      reserved,
      claimed: false,
    });

    if (reserved) {
      const acc = this.accounting.get(quest.token) ?? {
        totalRemainingPools: 0n,
        totalUnclaimedOwed: 0n,
      };
      this.quests.set(params.questId, {
        ...quest,
        winnersReserved: quest.winnersReserved + 1,
        remainingPool: quest.remainingPool - quest.rewardPerPass,
        unclaimedOwed: quest.unclaimedOwed + quest.rewardPerPass,
      });
      this.accounting.set(quest.token, {
        totalRemainingPools: acc.totalRemainingPools - quest.rewardPerPass,
        totalUnclaimedOwed: acc.totalUnclaimedOwed + quest.rewardPerPass,
      });
    }

    this.assertSolvencyInvariant(quest.token);
    return { txHash: null };
  }

  async claim(params: ClaimParams): Promise<ClaimResult> {
    const quest = this.quests.get(params.questId);
    if (!quest) {
      throw new QuestarContractError('QuestNotFound');
    }

    const subKey = this.submissionKey(params.questId, params.player);
    const sub = this.submissions.get(subKey);
    if (!sub) {
      throw new QuestarContractError('SubmissionNotFound');
    }
    if (sub.claimed) {
      throw new QuestarContractError('AlreadyClaimed');
    }
    if (sub.score < quest.passThreshold) {
      throw new QuestarContractError('ScoreBelowThreshold');
    }
    if (!sub.reserved || quest.winnersClaimed >= quest.maxWinners) {
      throw new QuestarContractError('MaxWinnersReached');
    }
    if (quest.unclaimedOwed < quest.rewardPerPass) {
      throw new QuestarContractError('InvariantViolation');
    }

    const payout = quest.rewardPerPass;
    this.submissions.set(subKey, { ...sub, claimed: true });
    this.quests.set(params.questId, {
      ...quest,
      winnersClaimed: quest.winnersClaimed + 1,
      unclaimedOwed: quest.unclaimedOwed - payout,
    });

    const acc = this.accounting.get(quest.token) ?? {
      totalRemainingPools: 0n,
      totalUnclaimedOwed: 0n,
    };
    this.accounting.set(quest.token, {
      totalRemainingPools: acc.totalRemainingPools,
      totalUnclaimedOwed: acc.totalUnclaimedOwed - payout,
    });

    this.contractBalances.set(
      quest.token,
      this.getContractBalance(quest.token) - payout,
    );
    const playerKey = this.walletBalanceKey(quest.token, params.player);
    this.walletBalances.set(
      playerKey,
      (this.walletBalances.get(playerKey) ?? 0n) + payout,
    );

    this.assertSolvencyInvariant(quest.token);
    return { payout, txHash: null };
  }

  async reveal(params: RevealParams): Promise<RevealResult> {
    const quest = this.quests.get(params.questId);
    if (!quest) {
      throw new QuestarContractError('QuestNotFound');
    }
    if (this.getNow() < quest.deadline) {
      throw new QuestarContractError('DeadlineNotReached');
    }
    if (quest.revealed) {
      throw new QuestarContractError('AlreadyRevealed');
    }

    const computed = await computeAnswerCommit(params.answers, params.salt);
    if (!bytesEqual(computed, quest.answerCommit)) {
      throw new QuestarContractError('InvalidReveal');
    }

    this.quests.set(params.questId, { ...quest, revealed: true });
    this.reveals.set(params.questId, {
      answers: new Uint8Array(params.answers),
      salt: new Uint8Array(params.salt),
    });
    return { txHash: null };
  }

  async reclaim(params: ReclaimParams): Promise<ReclaimResult> {
    const quest = this.quests.get(params.questId);
    if (!quest) {
      throw new QuestarContractError('QuestNotFound');
    }
    if (params.sponsor !== quest.sponsor) {
      throw new Error('Unauthorized: only the quest sponsor may reclaim funds.');
    }
    if (this.getNow() < quest.deadline) {
      throw new QuestarContractError('DeadlineNotReached');
    }
    if (quest.reclaimed) {
      throw new QuestarContractError('AlreadyReclaimed');
    }
    if (quest.remainingPool <= 0n) {
      throw new QuestarContractError('NothingToReclaim');
    }

    const amount = quest.remainingPool;
    this.quests.set(params.questId, {
      ...quest,
      remainingPool: 0n,
      reclaimed: true,
    });

    const acc = this.accounting.get(quest.token) ?? {
      totalRemainingPools: 0n,
      totalUnclaimedOwed: 0n,
    };
    this.accounting.set(quest.token, {
      totalRemainingPools: acc.totalRemainingPools - amount,
      totalUnclaimedOwed: acc.totalUnclaimedOwed,
    });

    this.contractBalances.set(
      quest.token,
      this.getContractBalance(quest.token) - amount,
    );
    const sponsorKey = this.walletBalanceKey(quest.token, quest.sponsor);
    this.walletBalances.set(
      sponsorKey,
      (this.walletBalances.get(sponsorKey) ?? 0n) + amount,
    );

    this.assertSolvencyInvariant(quest.token);
    return { amount, txHash: null };
  }

  async getQuest(questId: bigint): Promise<Quest | null> {
    const q = this.quests.get(questId);
    return q ? { ...q, answerCommit: new Uint8Array(q.answerCommit) } : null;
  }

  async getSubmission(
    questId: bigint,
    player: string,
  ): Promise<Submission | null> {
    const s = this.submissions.get(this.submissionKey(questId, player));
    return s ? { ...s } : null;
  }

  async getReveal(questId: bigint): Promise<AnswerReveal | null> {
    const r = this.reveals.get(questId);
    return r
      ? {
          answers: new Uint8Array(r.answers),
          salt: new Uint8Array(r.salt),
        }
      : null;
  }

  async listQuests(): Promise<Quest[]> {
    return Array.from(this.quests.values())
      .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
      .map((q) => ({ ...q, answerCommit: new Uint8Array(q.answerCommit) }));
  }

  async getTokenAccounting(token: string): Promise<TokenAccounting> {
    const acc = this.accounting.get(token);
    return acc
      ? { ...acc }
      : { totalRemainingPools: 0n, totalUnclaimedOwed: 0n };
  }
}

/**
 * Creates a `MockQuestarClient` pre-populated with Stellar-themed demo quests.
 */
export async function createSeededMockClient(): Promise<MockQuestarClient> {
  const client = new MockQuestarClient();
  const now = client.getNow();

  for (const spec of SEED_QUESTS) {
    client.mintMockTokens(
      spec.tokenAddress,
      DEFAULT_SPONSOR_ADDRESS,
      spec.rewardPerPass * BigInt(spec.maxWinners) * 5n,
    );
    const answerBytes = encodeAnswerKey(spec.answerKey);
    const commit = await computeAnswerCommit(answerBytes, spec.salt);
    const { questId } = await client.createQuest({
      sponsor: DEFAULT_SPONSOR_ADDRESS,
      token: spec.tokenAddress,
      rewardPerPass: spec.rewardPerPass,
      maxWinners: spec.maxWinners,
      passThreshold: spec.passThreshold,
      answerCommit: commit,
      deadline: now + BigInt(spec.deadlineOffsetSeconds),
      verifier: DEFAULT_VERIFIER_ADDRESS,
    });

    client.setQuestMetadata({
      questId,
      title: spec.title,
      description: spec.description,
      tokenSymbol: spec.tokenSymbol,
      tokenDecimals: spec.tokenDecimals,
      questions: spec.questions,
      localAnswerKey: spec.answerKey,
      localSalt: spec.salt,
    });
  }

  return client;
}
