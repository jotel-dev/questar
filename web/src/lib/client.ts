/**
 * `QuestarClient` interface mirroring the Soroban contract entrypoints.
 *
 * `MockQuestarClient` implements this interface in memory for local testing;
 * after Testnet deployment, a bindings-backed `SorobanQuestarClient` drops in
 * behind the exact same interface.
 */

import type {
  AnswerReveal,
  ClaimParams,
  CreateQuestParams,
  Quest,
  ReclaimParams,
  RevealParams,
  Submission,
  SubmitResultParams,
  TokenAccounting,
} from '../types/questar';

export interface QuestarClient {
  /** Creates and funds a new quest, returning its 1-indexed `quest_id`. */
  createQuest(params: CreateQuestParams): Promise<bigint>;

  /** Records a player's verified score (verifier-only, before deadline). */
  submitResult(params: SubmitResultParams): Promise<void>;

  /** Pays `reward_per_pass` to a passing, reserved player and returns the payout. */
  claim(params: ClaimParams): Promise<bigint>;

  /** Verifies `sha256(answers || salt) == answer_commit` after deadline and stores the key. */
  reveal(params: RevealParams): Promise<void>;

  /** Returns uncommitted `remaining_pool` tokens to the sponsor after deadline. */
  reclaim(params: ReclaimParams): Promise<bigint>;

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

  /** Returns current ledger timestamp (Unix seconds). */
  getNow(): bigint;
}
