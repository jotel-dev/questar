/**
 * `QuestarClient` interface mirroring the Soroban contract entrypoints and
 * verifier-backed trivia question / scoring endpoints.
 *
 * `MockQuestarClient` implements this interface in memory when `VITE_USE_MOCK=true` (default);
 * `RealQuestarClient` calls the deployed Testnet Soroban contract via `questar-bindings`
 * and `/verifier` when `VITE_USE_MOCK=false`.
 */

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

export interface QuestarClient {
  /** Whether this client runs in local in-memory mock mode. */
  readonly isMock: boolean;

  /** Creates and funds a new quest, returning its `questId` and on-chain `txHash`. */
  createQuest(params: CreateQuestParams): Promise<CreateQuestResult>;

  /** Records a player's verified score (verifier-only, before deadline). */
  submitResult(params: SubmitResultParams): Promise<{ txHash: string | null }>;

  /** Pays `reward_per_pass` to a passing, reserved player and returns payout + `txHash`. */
  claim(params: ClaimParams): Promise<ClaimResult>;

  /** Verifies `sha256(answers || salt) == answer_commit` after deadline and stores the key. */
  reveal(params: RevealParams): Promise<RevealResult>;

  /** Returns uncommitted `remaining_pool` tokens to the sponsor after deadline. */
  reclaim(params: ReclaimParams): Promise<ReclaimResult>;

  /** Fetches on-chain quest metadata and pool accounting. */
  getQuest(questId: bigint): Promise<Quest | null>;

  /** Fetches a player's submission for `questId`. */
  getSubmission(questId: bigint, player: string): Promise<Submission | null>;

  /** Fetches the revealed answer key and salt for `questId`, if revealed. */
  getReveal(questId: bigint): Promise<AnswerReveal | null>;

  /** Lists all quests (`1..=quest_count`) for the Quest List view. */
  listQuests(): Promise<Quest[]>;

  /** Fetches per-token aggregate pool accounting. */
  getTokenAccounting(token: string): Promise<TokenAccounting>;

  /**
   * Fetches public trivia questions for `questId` (never returns the answer key).
   * Backed by `GET /api/quests/:id/questions` in `RealQuestarClient`.
   */
  getQuestQuestions(questId: bigint): Promise<TriviaQuestion[]>;

  /**
   * Submits player answers for scoring and on-chain `submit_result`.
   * In `RealQuestarClient`, requests a nonce from `GET /api/nonce`, signs
   * `"questar:verify:<quest_id>:<nonce>"`, and posts to `POST /api/verify`.
   */
  submitAnswersAndVerify(
    params: VerifySubmissionParams,
  ): Promise<VerifySubmissionResult>;

  /** Optional server-side quest draft registration (`POST /api/quests` without exposing salt). */
  createServerQuestDraft?(input: {
    title: string;
    description: string;
    questions: TriviaQuestion[];
    answerKey: string[];
    passThreshold: number;
  }): Promise<ServerQuestDraftResult>;

  /** Optional binding of a server-side draft to its confirmed on-chain `questId`. */
  bindServerQuestDraft?(draftId: string, questId: bigint): Promise<void>;

  /** Optional trigger for `POST /api/quests/:id/reveal` using the server-held salt. */
  revealViaVerifier?(questId: bigint): Promise<RevealResult>;

  /** Returns cached off-chain display metadata for a quest if available. */
  getQuestMetadata(questId: bigint): QuestMetadata | null;

  /** Stores off-chain display metadata for a newly created quest. */
  setQuestMetadata(meta: QuestMetadata): void;

  /** Returns known token balance for display (mock balance or 0n). */
  getWalletBalance(token: string, owner: string): bigint;

  /** Returns current ledger timestamp (Unix seconds). */
  getNow(): bigint;
}
