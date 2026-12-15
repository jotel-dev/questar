import type { QuestarClient } from './client';
import { STELLAR_TESTNET_CONFIG } from './stellar';
import type {
  AnswerReveal,
  ClaimParams,
  CreateQuestParams,
  Quest,
  QuestMetadata,
  ReclaimParams,
  RevealParams,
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

const NOT_DEPLOYED_ERROR =
  'Questar contract is not deployed yet on Stellar Testnet. Deploy the contract and wire generated bindings, or set VITE_USE_MOCK=true for local mock mode.';

/**
 * Skeleton `QuestarClient` for Stellar Testnet (`VITE_USE_MOCK=false`).
 *
 * Reads `VITE_QUESTAR_CONTRACT_ID`, `VITE_STELLAR_RPC_URL`, and `VITE_VERIFIER_URL`
 * from environment variables. On-chain contract methods throw `"not deployed yet"`
 * until generated Soroban bindings are wired after Testnet deployment, while
 * `getQuestQuestions` and `submitAnswersAndVerify` call the real `/verifier` API
 * using the signed nonce flow (`questar:verify:<quest_id>:<nonce>`).
 */
export class RealQuestarClient implements QuestarClient {
  public readonly isMock = false;
  public readonly config: RealQuestarClientConfig;
  private metadata = new Map<bigint, QuestMetadata>();

  constructor(config?: Partial<RealQuestarClientConfig>) {
    this.config = {
      contractId: config?.contractId ?? STELLAR_TESTNET_CONFIG.contractId,
      rpcUrl: config?.rpcUrl ?? STELLAR_TESTNET_CONFIG.rpcUrl,
      networkPassphrase:
        config?.networkPassphrase ?? STELLAR_TESTNET_CONFIG.networkPassphrase,
      verifierUrl: (
        config?.verifierUrl ?? STELLAR_TESTNET_CONFIG.verifierUrl
      ).replace(/\/+$/, ''),
    };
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
    const data = (await res.json()) as { questions: TriviaQuestion[] };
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
    };
    return {
      score: result.score,
      passed: result.passed,
      reserved: result.passed,
    };
  }

  async createQuest(_params: CreateQuestParams): Promise<bigint> {
    void _params;
    throw new Error(NOT_DEPLOYED_ERROR);
  }

  async submitResult(_params: SubmitResultParams): Promise<void> {
    void _params;
    throw new Error(NOT_DEPLOYED_ERROR);
  }

  async claim(_params: ClaimParams): Promise<bigint> {
    void _params;
    throw new Error(NOT_DEPLOYED_ERROR);
  }

  async reveal(_params: RevealParams): Promise<void> {
    void _params;
    throw new Error(NOT_DEPLOYED_ERROR);
  }

  async reclaim(_params: ReclaimParams): Promise<bigint> {
    void _params;
    throw new Error(NOT_DEPLOYED_ERROR);
  }

  async getQuest(_questId: bigint): Promise<Quest | null> {
    void _questId;
    throw new Error(NOT_DEPLOYED_ERROR);
  }

  async getSubmission(
    _questId: bigint,
    _player: string,
  ): Promise<Submission | null> {
    void _questId;
    void _player;
    throw new Error(NOT_DEPLOYED_ERROR);
  }

  async getReveal(_questId: bigint): Promise<AnswerReveal | null> {
    void _questId;
    throw new Error(NOT_DEPLOYED_ERROR);
  }

  async listQuests(): Promise<Quest[]> {
    throw new Error(NOT_DEPLOYED_ERROR);
  }

  async getTokenAccounting(_token: string): Promise<TokenAccounting> {
    void _token;
    throw new Error(NOT_DEPLOYED_ERROR);
  }
}
