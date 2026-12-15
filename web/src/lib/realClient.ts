import { Buffer } from 'buffer';
import {
  Client as BindingsClient,
  type AnswerReveal as BindingsAnswerReveal,
  type Quest as BindingsQuest,
  type Submission as BindingsSubmission,
} from 'questar-bindings';
import type { QuestarClient } from './client';
import { errorNameFromCode, QuestarContractError } from './errors';
import { STELLAR_TESTNET_CONFIG, TESTNET_NATIVE_XLM_SAC_ID } from './stellar';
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
  ServerQuestDraftResult,
  Submission,
  SubmitResultParams,
  TokenAccounting,
  TriviaQuestion,
  VerifySubmissionParams,
  VerifySubmissionResult,
} from '../types/questar';

export interface RealQuestarClientConfig {
  contractId: string;
  rpcUrl: string;
  networkPassphrase: string;
  verifierUrl: string;
}

export type WalletSignTransactionFn = (
  xdr: string,
  opts?: { networkPassphrase?: string; address?: string },
) => Promise<{ signedTxXdr: string; signerAddress?: string }>;

/**
 * Minimal structural subset of `questar-bindings` `Client` used by `RealQuestarClient`
 * so unit tests can inject a stub bindings instance without hitting Testnet RPC.
 */
export type BindingsClientFactory = (opts: {
  publicKey?: string;
  signTransaction?: WalletSignTransactionFn;
}) => BindingsClient;

function mapQuest(q: BindingsQuest): Quest {
  return {
    id: q.id,
    sponsor: q.sponsor,
    token: q.token,
    rewardPerPass: q.reward_per_pass,
    maxWinners: q.max_winners,
    passThreshold: q.pass_threshold,
    answerCommit: new Uint8Array(q.answer_commit),
    deadline: q.deadline,
    verifier: q.verifier,
    winnersClaimed: q.winners_claimed,
    winnersReserved: q.winners_reserved,
    remainingPool: q.remaining_pool,
    unclaimedOwed: q.unclaimed_owed,
    revealed: q.revealed,
    reclaimed: q.reclaimed,
  };
}

function mapSubmission(s: BindingsSubmission): Submission {
  return {
    score: s.score,
    reserved: s.reserved,
    claimed: s.claimed,
  };
}

function mapReveal(r: BindingsAnswerReveal): AnswerReveal {
  return {
    answers: new Uint8Array(r.answers),
    salt: new Uint8Array(r.salt),
  };
}

function unwrapBindingResult<T>(
  result: { isErr(): boolean; unwrap(): T; unwrapErr(): unknown },
): T {
  if (!result.isErr()) {
    return result.unwrap();
  }
  const errObj = result.unwrapErr() as { code?: number; message?: string };
  if (typeof errObj?.code === 'number') {
    const name = errorNameFromCode(errObj.code);
    if (name) {
      throw new QuestarContractError(name);
    }
  }
  throw new Error(errObj?.message || 'Contract returned an error.');
}

function extractTxHash(sent: {
  sendTransactionResponse?: { hash?: string };
  getTransactionResponse?: { txHash?: string };
}): string | null {
  return (
    sent.sendTransactionResponse?.hash ??
    sent.getTransactionResponse?.txHash ??
    null
  );
}

/**
 * Live Stellar Testnet `QuestarClient` backed by generated `questar-bindings`
 * (`CDDSGRKHZQAZPYJIETYOET3IDW5TYP6FKZRLAAVCBUHVRGKOXP6BHKQ2`),
 * `@creit.tech/stellar-wallets-kit` transaction signing, and the `/verifier` API.
 */
export class RealQuestarClient implements QuestarClient {
  public readonly isMock = false;
  public readonly config: RealQuestarClientConfig;
  private readonly signTx: WalletSignTransactionFn;
  private readonly bindingsFactory: BindingsClientFactory;
  private metadata = new Map<bigint, QuestMetadata>();

  constructor(
    config?: Partial<RealQuestarClientConfig>,
    opts?: {
      signTransaction?: WalletSignTransactionFn;
      bindingsFactory?: BindingsClientFactory;
    },
  ) {
    this.config = {
      contractId: config?.contractId ?? STELLAR_TESTNET_CONFIG.contractId,
      rpcUrl: config?.rpcUrl ?? STELLAR_TESTNET_CONFIG.rpcUrl,
      networkPassphrase:
        config?.networkPassphrase ?? STELLAR_TESTNET_CONFIG.networkPassphrase,
      verifierUrl: (
        config?.verifierUrl ?? STELLAR_TESTNET_CONFIG.verifierUrl
      ).replace(/\/+$/, ''),
    };
    this.signTx =
      opts?.signTransaction ??
      (async (xdr, txOpts) => {
        const { signTransactionWithWallet } = await import('./wallet');
        return signTransactionWithWallet(xdr, txOpts);
      });
    this.bindingsFactory =
      opts?.bindingsFactory ??
      (({ publicKey, signTransaction }) =>
        new BindingsClient({
          contractId: this.config.contractId,
          networkPassphrase: this.config.networkPassphrase,
          rpcUrl: this.config.rpcUrl,
          publicKey,
          signTransaction,
        }));
  }

  private createBindings(signerAddress?: string): BindingsClient {
    return this.bindingsFactory({
      publicKey: signerAddress,
      signTransaction: signerAddress
        ? (xdr, txOpts) =>
            this.signTx(xdr, {
              address: txOpts?.address ?? signerAddress,
              networkPassphrase:
                txOpts?.networkPassphrase ?? this.config.networkPassphrase,
            })
        : undefined,
    });
  }

  getNow(): bigint {
    return BigInt(Math.floor(Date.now() / 1000));
  }

  getQuestMetadata(questId: bigint): QuestMetadata | null {
    return this.metadata.get(questId) ?? null;
  }

  setQuestMetadata(meta: QuestMetadata): void {
    this.metadata.set(meta.questId, meta);
  }

  getWalletBalance(_token: string, _owner: string): bigint {
    void _token;
    void _owner;
    return 0n;
  }

  async createServerQuestDraft(input: {
    title: string;
    description: string;
    questions: TriviaQuestion[];
    answerKey: string[];
    passThreshold: number;
  }): Promise<ServerQuestDraftResult> {
    const res = await fetch(`${this.config.verifierUrl}/api/quests`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(input),
    });
    if (!res.ok) {
      const body = (await res.json().catch(() => ({}))) as { error?: string };
      throw new Error(body.error || 'Failed to register quest on verifier.');
    }
    const data = (await res.json()) as {
      draftId: string;
      answerCommitHex: string;
      questionCount: number;
    };
    return data;
  }

  async bindServerQuestDraft(draftId: string, questId: bigint): Promise<void> {
    const res = await fetch(
      `${this.config.verifierUrl}/api/quests/${encodeURIComponent(draftId)}/bind`,
      {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ questId: questId.toString() }),
      },
    );
    if (!res.ok) {
      const body = (await res.json().catch(() => ({}))) as { error?: string };
      throw new Error(
        body.error || `Failed to bind verifier draft to quest #${questId.toString()}.`,
      );
    }
  }

  async revealViaVerifier(questId: bigint): Promise<RevealResult> {
    const res = await fetch(
      `${this.config.verifierUrl}/api/quests/${questId.toString()}/reveal`,
      { method: 'POST' },
    );
    if (!res.ok) {
      const body = (await res.json().catch(() => ({}))) as { error?: string };
      throw new Error(body.error || 'Verifier reveal request failed.');
    }
    const data = (await res.json()) as { txHash: string | null };
    return { txHash: data.txHash ?? null };
  }

  async getQuestQuestions(questId: bigint): Promise<TriviaQuestion[]> {
    const res = await fetch(
      `${this.config.verifierUrl}/api/quests/${questId.toString()}/questions`,
    );
    if (!res.ok) {
      const body = (await res.json().catch(() => ({}))) as { error?: string };
      throw new Error(
        body.error || `Failed to load questions for quest #${questId.toString()}.`,
      );
    }
    const data = (await res.json()) as {
      title?: string;
      description?: string;
      questions: TriviaQuestion[];
    };
    const existing = this.metadata.get(questId);
    this.metadata.set(questId, {
      questId,
      title: data.title || existing?.title || `Quest #${questId.toString()}`,
      description: data.description ?? existing?.description ?? '',
      tokenSymbol: existing?.tokenSymbol ?? 'XLM',
      tokenDecimals: existing?.tokenDecimals ?? 7,
      questions: data.questions,
    });
    return data.questions;
  }

  async submitAnswersAndVerify(
    params: VerifySubmissionParams,
  ): Promise<VerifySubmissionResult> {
    if (!params.signMessage) {
      throw new Error(
        'Connect a Stellar wallet to sign the verification challenge before submitting.',
      );
    }

    const nonceRes = await fetch(`${this.config.verifierUrl}/api/nonce`);
    if (!nonceRes.ok) {
      throw new Error('Failed to request verification nonce from verifier service.');
    }
    const { nonce } = (await nonceRes.json()) as { nonce: string };

    const challenge = `questar:verify:${params.questId.toString()}:${nonce}`;
    const signature = await params.signMessage(challenge);

    const verifyRes = await fetch(`${this.config.verifierUrl}/api/verify`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        questId: params.questId.toString(),
        player: params.player,
        answers: params.answers,
        nonce,
        signature,
      }),
    });

    if (!verifyRes.ok) {
      const errBody = (await verifyRes.json().catch(() => ({}))) as {
        error?: string;
      };
      throw new Error(errBody.error || 'Verifier rejected submission.');
    }

    const result = (await verifyRes.json()) as {
      score: number;
      passed: boolean;
      txHash?: string | null;
      submission?: { txHash?: string | null };
    };

    const onChainSub = await this.getSubmission(
      params.questId,
      params.player,
    ).catch(() => null);

    return {
      score: result.score,
      passed: result.passed,
      reserved: onChainSub ? onChainSub.reserved : result.passed,
      txHash: result.txHash ?? result.submission?.txHash ?? null,
    };
  }

  async createQuest(params: CreateQuestParams): Promise<CreateQuestResult> {
    if (!params.sponsor) {
      throw new Error('Connect a sponsor wallet before creating a quest.');
    }
    const bindings = this.createBindings(params.sponsor);
    const assembled = await bindings.create_quest({
      sponsor: params.sponsor,
      token: params.token,
      reward_per_pass: params.rewardPerPass,
      max_winners: params.maxWinners,
      pass_threshold: params.passThreshold,
      answer_commit: Buffer.from(params.answerCommit),
      deadline: params.deadline,
      verifier: params.verifier,
    });
    const sent = await assembled.signAndSend();
    const questId = unwrapBindingResult(sent.result);
    return { questId, txHash: extractTxHash(sent) };
  }

  async submitResult(
    params: SubmitResultParams,
  ): Promise<{ txHash: string | null }> {
    const signer = params.caller ?? params.player;
    const bindings = this.createBindings(signer);
    const assembled = await bindings.submit_result({
      quest_id: params.questId,
      player: params.player,
      score: params.score,
    });
    const sent = await assembled.signAndSend();
    unwrapBindingResult(sent.result);
    return { txHash: extractTxHash(sent) };
  }

  async claim(params: ClaimParams): Promise<ClaimResult> {
    if (!params.player) {
      throw new Error('Connect your player wallet before claiming a reward.');
    }
    const bindings = this.createBindings(params.player);
    const assembled = await bindings.claim({
      quest_id: params.questId,
      player: params.player,
    });
    const sent = await assembled.signAndSend();
    const payout = unwrapBindingResult(sent.result);
    return { payout, txHash: extractTxHash(sent) };
  }

  async reveal(params: RevealParams): Promise<RevealResult> {
    const bindings = this.createBindings();
    const assembled = await bindings.reveal({
      quest_id: params.questId,
      answers: Buffer.from(params.answers),
      salt: Buffer.from(params.salt),
    });
    const sent = await assembled.signAndSend();
    unwrapBindingResult(sent.result);
    return { txHash: extractTxHash(sent) };
  }

  async reclaim(params: ReclaimParams): Promise<ReclaimResult> {
    if (!params.sponsor) {
      throw new Error('Connect the sponsor wallet before reclaiming funds.');
    }
    const bindings = this.createBindings(params.sponsor);
    const assembled = await bindings.reclaim({
      quest_id: params.questId,
    });
    const sent = await assembled.signAndSend();
    const amount = unwrapBindingResult(sent.result);
    return { amount, txHash: extractTxHash(sent) };
  }

  async getQuest(questId: bigint): Promise<Quest | null> {
    const bindings = this.createBindings();
    const assembled = await bindings.get_quest({ quest_id: questId });
    return assembled.result ? mapQuest(assembled.result) : null;
  }

  async getSubmission(
    questId: bigint,
    player: string,
  ): Promise<Submission | null> {
    const bindings = this.createBindings();
    const assembled = await bindings.get_submission({
      quest_id: questId,
      player,
    });
    return assembled.result ? mapSubmission(assembled.result) : null;
  }

  async getReveal(questId: bigint): Promise<AnswerReveal | null> {
    const bindings = this.createBindings();
    const assembled = await bindings.get_reveal({ quest_id: questId });
    return assembled.result ? mapReveal(assembled.result) : null;
  }

  async listQuests(): Promise<Quest[]> {
    const bindings = this.createBindings();
    const countTx = await bindings.quest_count();
    const count = countTx.result;
    const quests: Quest[] = [];

    for (let id = 1n; id <= count; id += 1n) {
      const q = await this.getQuest(id);
      if (!q) continue;
      quests.push(q);

      if (!this.metadata.has(id)) {
        const tokenSymbol =
          q.token === TESTNET_NATIVE_XLM_SAC_ID ? 'XLM' : 'TOKEN';
        this.metadata.set(id, {
          questId: id,
          title: `Quest #${id.toString()}`,
          description: '',
          tokenSymbol,
          tokenDecimals: 7,
          questions: [],
        });
        // Best-effort fetch public title/questions from verifier if available.
        void this.getQuestQuestions(id).catch(() => undefined);
      }
    }

    return quests;
  }

  async getTokenAccounting(token: string): Promise<TokenAccounting> {
    const bindings = this.createBindings();
    const assembled = await bindings.get_token_accounting({ token });
    return {
      totalRemainingPools: assembled.result.total_remaining_pools,
      totalUnclaimedOwed: assembled.result.total_unclaimed_owed,
    };
  }
}
