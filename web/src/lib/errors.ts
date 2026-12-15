/**
 * Typed mapping of every `contracts/questar/src/errors.rs` error code (`1..=18`)
 * to user-friendly UI messages.
 */

export const QuestarErrorCode = {
  InvalidReward: 1,
  InvalidMaxWinners: 2,
  InvalidPassThreshold: 3,
  InvalidDeadline: 4,
  ArithmeticOverflow: 5,
  QuestNotFound: 6,
  DeadlinePassed: 7,
  DeadlineNotReached: 8,
  AlreadySubmitted: 9,
  SubmissionNotFound: 10,
  ScoreBelowThreshold: 11,
  MaxWinnersReached: 12,
  AlreadyClaimed: 13,
  AlreadyRevealed: 14,
  InvalidReveal: 15,
  AlreadyReclaimed: 16,
  NothingToReclaim: 17,
  InvariantViolation: 18,
} as const;

export type QuestarErrorName = keyof typeof QuestarErrorCode;
export type QuestarErrorNumber = (typeof QuestarErrorCode)[QuestarErrorName];

const CODE_TO_NAME: Record<number, QuestarErrorName> = Object.fromEntries(
  Object.entries(QuestarErrorCode).map(([name, code]) => [
    code,
    name as QuestarErrorName,
  ]),
);

export const FRIENDLY_ERROR_MESSAGES: Record<QuestarErrorName, string> = {
  InvalidReward: 'Reward per winner must be greater than zero.',
  InvalidMaxWinners: 'Maximum winners must be at least 1.',
  InvalidPassThreshold: 'Pass threshold must be at least 1%.',
  InvalidDeadline: 'Deadline must be set strictly in the future.',
  ArithmeticOverflow:
    'Prize pool calculation overflowed. Try a smaller reward or winner cap.',
  QuestNotFound: 'That quest could not be found on-chain.',
  DeadlinePassed:
    'This quest has passed its deadline. New submissions are closed.',
  DeadlineNotReached:
    'This action is locked until the quest deadline has passed.',
  AlreadySubmitted: 'You have already submitted answers for this quest.',
  SubmissionNotFound:
    'No verified score was found for your wallet on this quest.',
  ScoreBelowThreshold:
    'Your score did not reach the pass threshold required for a reward.',
  MaxWinnersReached:
    'All winner slots for this quest were reserved before your submission.',
  AlreadyClaimed: 'You have already claimed your reward for this quest.',
  AlreadyRevealed: 'The answer key for this quest has already been revealed.',
  InvalidReveal:
    'Reveal failed: SHA-256(answers || salt) does not match the on-chain commitment.',
  AlreadyReclaimed:
    'Unclaimed funds for this quest have already been reclaimed by the sponsor.',
  NothingToReclaim:
    'There are no uncommitted funds left to reclaim — all prize slots are reserved or claimed.',
  InvariantViolation:
    'Contract solvency or token transfer check failed. Fee-on-transfer tokens are not supported.',
};

export class QuestarContractError extends Error {
  public readonly code: QuestarErrorNumber;
  public readonly errorName: QuestarErrorName;
  public readonly friendlyMessage: string;

  constructor(errorName: QuestarErrorName, detail?: string) {
    const code = QuestarErrorCode[errorName];
    const friendlyMessage = FRIENDLY_ERROR_MESSAGES[errorName];
    super(detail ? `${friendlyMessage} (${detail})` : friendlyMessage);
    this.name = 'QuestarContractError';
    this.code = code;
    this.errorName = errorName;
    this.friendlyMessage = friendlyMessage;
  }
}

/**
 * Resolves a Soroban numeric contract error code (`#1`..`#18`) to its typed name.
 */
export function errorNameFromCode(code: number): QuestarErrorName | null {
  return CODE_TO_NAME[code] ?? null;
}

/**
 * Converts a `QuestarContractError`, Soroban RPC host error string (`Error(Contract, #12)`),
 * or generic exception into a concise, user-friendly UI message.
 */
export function formatQuestarError(err: unknown): string {
  if (err instanceof QuestarContractError) {
    return err.friendlyMessage;
  }

  const raw = err instanceof Error ? err.message : String(err);

  // Match Soroban HostError patterns such as `Error(Contract, #12)` or `Contract, #12`.
  const contractCodeMatch = raw.match(/Contract,\s*#?(\d+)/i);
  if (contractCodeMatch) {
    const code = Number(contractCodeMatch[1]);
    const name = errorNameFromCode(code);
    if (name) {
      return FRIENDLY_ERROR_MESSAGES[name];
    }
  }

  // Match named variants if surfaced directly by generated bindings.
  for (const name of Object.keys(FRIENDLY_ERROR_MESSAGES) as QuestarErrorName[]) {
    if (raw.includes(name)) {
      return FRIENDLY_ERROR_MESSAGES[name];
    }
  }

  if (/auth|unauthorized|require_auth/i.test(raw)) {
    return 'Wallet authorization failed. Switch to the required Sponsor, Verifier, or Player wallet.';
  }

  return raw || 'An unexpected error occurred.';
}
