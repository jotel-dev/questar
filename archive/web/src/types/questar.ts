/**
 * TypeScript domain types mirroring the Questar Soroban contract (`contracts/questar/src/types.rs`)
 * plus off-chain trivia question metadata used by the frontend.
 */

export interface Quest {
  id: bigint;
  sponsor: string;
  token: string;
  rewardPerPass: bigint;
  maxWinners: number;
  passThreshold: number;
  answerCommit: Uint8Array;
  deadline: bigint;
  verifier: string;
  winnersClaimed: number;
  winnersReserved: number;
  remainingPool: bigint;
  unclaimedOwed: bigint;
  revealed: boolean;
  reclaimed: boolean;
}

export interface Submission {
  score: number;
  reserved: boolean;
  claimed: boolean;
}

export interface AnswerReveal {
  answers: Uint8Array;
  salt: Uint8Array;
}

export interface TokenAccounting {
  totalRemainingPools: bigint;
  totalUnclaimedOwed: bigint;
}

export interface CreateQuestParams {
  sponsor: string;
  token: string;
  rewardPerPass: bigint;
  maxWinners: number;
  passThreshold: number;
  answerCommit: Uint8Array;
  deadline: bigint;
  verifier: string;
}

export interface SubmitResultParams {
  questId: bigint;
  player: string;
  score: number;
  /** Caller address for mock auth verification (must equal quest.verifier). */
  caller?: string;
}

export interface ClaimParams {
  questId: bigint;
  player: string;
}

export interface RevealParams {
  questId: bigint;
  answers: Uint8Array;
  salt: Uint8Array;
}

export interface ReclaimParams {
  questId: bigint;
  /** Caller address for mock auth verification (must equal quest.sponsor). */
  sponsor: string;
}

export interface TriviaQuestion {
  id: string;
  prompt: string;
  options: [string, string, string, string];
}

export interface QuestMetadata {
  questId: bigint;
  title: string;
  description: string;
  tokenSymbol: string;
  tokenDecimals: number;
  questions: TriviaQuestion[];
  /** Optional local-only answer key & salt for mock play/reveal testing (never exposed to Play page). */
  localAnswerKey?: string[];
  localSalt?: string;
}

export interface VerifySubmissionParams {
  questId: bigint;
  player: string;
  answers: string[];
  /** Required in real mode to sign `"questar:verify:<quest_id>:<nonce>"` via wallet kit. */
  signMessage?: (message: string) => Promise<string>;
}

export interface VerifySubmissionResult {
  score: number;
  passed: boolean;
  reserved: boolean;
  txHash: string | null;
}

export interface CreateQuestResult {
  questId: bigint;
  txHash: string | null;
}

export interface ClaimResult {
  payout: bigint;
  txHash: string | null;
}

export interface RevealResult {
  txHash: string | null;
}

export interface ReclaimResult {
  amount: bigint;
  txHash: string | null;
}

export interface ServerQuestDraftResult {
  draftId: string;
  answerCommitHex: string;
  questionCount: number;
}
