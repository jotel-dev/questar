import { Buffer } from "buffer";
import { Address } from "@stellar/stellar-sdk";
import {
  AssembledTransaction,
  Client as ContractClient,
  ClientOptions as ContractClientOptions,
  MethodOptions,
  Result,
  Spec as ContractSpec,
} from "@stellar/stellar-sdk/contract";
import type {
  u32,
  i32,
  u64,
  i64,
  u128,
  i128,
  u256,
  i256,
  Option,
  Timepoint,
  Duration,
} from "@stellar/stellar-sdk/contract";
export * from "@stellar/stellar-sdk";
export * as contract from "@stellar/stellar-sdk/contract";
export * as rpc from "@stellar/stellar-sdk/rpc";

if (typeof window !== "undefined") {
  //@ts-ignore Buffer exists
  window.Buffer = window.Buffer || Buffer;
}


export const networks = {
  testnet: {
    networkPassphrase: "Test SDF Network ; September 2015",
    contractId: "CDDSGRKHZQAZPYJIETYOET3IDW5TYP6FKZRLAAVCBUHVRGKOXP6BHKQ2",
  }
} as const


/**
 * Persistent metadata and accounting state for a single trivia quest.
 */
export interface Quest {
  /**
 * SHA-256 commitment `sha256(answers || salt)` of the answer key.
 */
answer_commit: Buffer;
  /**
 * Ledger timestamp (Unix seconds) at which submissions close and reveal/reclaim open.
 */
deadline: u64;
  /**
 * Unique identifier for the quest.
 */
id: u64;
  /**
 * Maximum number of winners who may claim rewards.
 */
max_winners: u32;
  /**
 * Minimum score required to qualify for a reward.
 */
pass_threshold: u32;
  /**
 * Whether the sponsor has reclaimed uncommitted funds after the deadline.
 */
reclaimed: boolean;
  /**
 * Uncommitted prize pool funds not yet reserved for passing players or reclaimed.
 */
remaining_pool: i128;
  /**
 * Whether the answer key has been revealed and verified on-chain.
 */
revealed: boolean;
  /**
 * Fixed token payout for each passing winner.
 */
reward_per_pass: i128;
  /**
 * Sponsor who funded the prize pool and may reclaim uncommitted funds.
 */
sponsor: string;
  /**
 * SAC or Soroban token contract address used for payouts.
 */
token: string;
  /**
 * Funds reserved for passing players who have not yet claimed their rewards.
 */
unclaimed_owed: i128;
  /**
 * Authorized backend verifier address permitted to submit player scores.
 */
verifier: string;
  /**
 * Number of players who have claimed rewards so far.
 */
winners_claimed: u32;
  /**
 * Number of passing players who earned a reserved winner slot (capped at `max_winners`).
 */
winners_reserved: u32;
}


/**
 * Recorded result for a single player in a quest.
 */
export interface Submission {
  /**
 * Whether this player has already claimed their reward.
 */
claimed: boolean;
  /**
 * Whether this player earned a reserved winner slot at submission time.
 */
reserved: boolean;
  /**
 * Score posted by the quest's verifier.
 */
score: u32;
}


/**
 * Revealed answer key preimage stored on-chain after the deadline.
 */
export interface AnswerReveal {
  /**
 * Canonical serialized answer key bytes.
 */
answers: Buffer;
  /**
 * Commitment salt bytes concatenated after `answers` before hashing.
 */
salt: Buffer;
}


/**
 * Aggregate per-token liabilities tracked across all quests.
 * 
 * The contract enforces the donation-safe invariant:
 * `token.balance(contract) >= total_remaining_pools + total_unclaimed_owed`.
 */
export interface TokenAccounting {
  /**
 * Sum of `Quest::remaining_pool` across all quests using this token.
 */
total_remaining_pools: i128;
  /**
 * Sum of `Quest::unclaimed_owed` across all quests using this token.
 */
total_unclaimed_owed: i128;
}

/**
 * Errors emitted by the Questar Soroban contract.
 */
export const Errors = {
  /**
   * `reward_per_pass` must be strictly greater than zero.
   */
  1: {message:"InvalidReward"},
  /**
   * `max_winners` must be at least 1.
   */
  2: {message:"InvalidMaxWinners"},
  /**
   * `pass_threshold` must be at least 1.
   */
  3: {message:"InvalidPassThreshold"},
  /**
   * `deadline` must be strictly greater than the current ledger timestamp.
   */
  4: {message:"InvalidDeadline"},
  /**
   * Checked arithmetic overflow or underflow occurred.
   */
  5: {message:"ArithmeticOverflow"},
  /**
   * No quest exists for the requested `quest_id`.
   */
  6: {message:"QuestNotFound"},
  /**
   * The quest deadline has passed and submissions are closed.
   */
  7: {message:"DeadlinePassed"},
  /**
   * The quest deadline has not yet been reached.
   */
  8: {message:"DeadlineNotReached"},
  /**
   * A result has already been submitted for this player and quest.
   */
  9: {message:"AlreadySubmitted"},
  /**
   * No submission exists for this player and quest.
   */
  10: {message:"SubmissionNotFound"},
  /**
   * The player's score did not meet the quest's `pass_threshold`.
   */
  11: {message:"ScoreBelowThreshold"},
  /**
   * All winner reward slots for this quest have already been reserved or claimed.
   */
  12: {message:"MaxWinnersReached"},
  /**
   * The player has already claimed their reward for this quest.
   */
  13: {message:"AlreadyClaimed"},
  /**
   * The answer key for this quest has already been revealed.
   */
  14: {message:"AlreadyRevealed"},
  /**
   * `sha256(answers || salt)` did not match the committed `answer_commit`.
   */
  15: {message:"InvalidReveal"},
  /**
   * Uncommitted funds for this quest have already been reclaimed.
   */
  16: {message:"AlreadyReclaimed"},
  /**
   * There are no uncommitted funds left in the quest's remaining pool.
   */
  17: {message:"NothingToReclaim"},
  /**
   * Contract token balance fell below liabilities or a transfer delta did not match expected amount.
   */
  18: {message:"InvariantViolation"}
}






export interface Client {
  /**
   * Construct and simulate a claim transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Pays the fixed quest reward to a passing, reserved `player`.
   * 
   * Requires `submission.score >= quest.pass_threshold`, `submission.reserved`,
   * and `quest.winners_claimed < quest.max_winners`. Reserved winners may claim
   * either before or after the deadline (even after the sponsor reclaims
   * uncommitted funds).
   * 
   * # Authorization
   * Requires `player` authorization.
   * 
   * # Errors
   * - [`Error::QuestNotFound`] if `quest_id` does not exist.
   * - [`Error::SubmissionNotFound`] if no score was submitted for `player`.
   * - [`Error::AlreadyClaimed`] if `player` has already claimed.
   * - [`Error::ScoreBelowThreshold`] if `submission.score < quest.pass_threshold`.
   * - [`Error::MaxWinnersReached`] if the player was not reserved or `winners_claimed >= max_winners`.
   */
  claim: ({quest_id, player}: {quest_id: u64, player: string}, options?: MethodOptions) => Promise<AssembledTransaction<Result<i128>>>

  /**
   * Construct and simulate a reveal transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Reveals and verifies the committed answer key at or after `quest.deadline`.
   * 
   * Computes `sha256(answers || salt)` and checks it against `quest.answer_commit`.
   * Because the preimage itself is cryptographically authenticated by SHA-256,
   * any caller holding `(answers, salt)` may publish the reveal once the
   * deadline has been reached.
   * 
   * # Errors
   * - [`Error::QuestNotFound`] if `quest_id` does not exist.
   * - [`Error::DeadlineNotReached`] if `current timestamp < quest.deadline`.
   * - [`Error::AlreadyRevealed`] if the answer key was already revealed.
   * - [`Error::InvalidReveal`] if `sha256(answers || salt) != quest.answer_commit`.
   */
  reveal: ({quest_id, answers, salt}: {quest_id: u64, answers: Buffer, salt: Buffer}, options?: MethodOptions) => Promise<AssembledTransaction<Result<void>>>

  /**
   * Construct and simulate a reclaim transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Returns uncommitted `remaining_pool` tokens to `quest.sponsor` at or
   * after `quest.deadline`.
   * 
   * Funds reserved in `unclaimed_owed` for passing players who have not yet
   * claimed remain safely held in the contract.
   * 
   * # Authorization
   * Requires `quest.sponsor` authorization.
   * 
   * # Errors
   * - [`Error::QuestNotFound`] if `quest_id` does not exist.
   * - [`Error::DeadlineNotReached`] if `current timestamp < quest.deadline`.
   * - [`Error::AlreadyReclaimed`] if the sponsor already reclaimed this quest.
   * - [`Error::NothingToReclaim`] if `quest.remaining_pool == 0`.
   */
  reclaim: ({quest_id}: {quest_id: u64}, options?: MethodOptions) => Promise<AssembledTransaction<Result<i128>>>

  /**
   * Construct and simulate a get_quest transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Returns the stored [`Quest`] metadata and accounting state for `quest_id`.
   */
  get_quest: ({quest_id}: {quest_id: u64}, options?: MethodOptions) => Promise<AssembledTransaction<Option<Quest>>>

  /**
   * Construct and simulate a get_reveal transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Returns the revealed [`AnswerReveal`] for `quest_id`, if revealed.
   */
  get_reveal: ({quest_id}: {quest_id: u64}, options?: MethodOptions) => Promise<AssembledTransaction<Option<AnswerReveal>>>

  /**
   * Construct and simulate a quest_count transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Returns the total number of quests created.
   */
  quest_count: (options?: MethodOptions) => Promise<AssembledTransaction<u64>>

  /**
   * Construct and simulate a create_quest transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Creates a new trivia quest and transfers `reward_per_pass * max_winners`
   * tokens from `sponsor` into the contract.
   * 
   * # Authorization
   * Requires `sponsor` authorization (including for the token transfer).
   * 
   * # Errors
   * - [`Error::InvalidReward`] if `reward_per_pass <= 0`.
   * - [`Error::InvalidMaxWinners`] if `max_winners == 0`.
   * - [`Error::InvalidPassThreshold`] if `pass_threshold == 0`.
   * - [`Error::InvalidDeadline`] if `deadline <= current ledger timestamp`.
   * - [`Error::ArithmeticOverflow`] if `reward_per_pass * max_winners` overflows.
   * - [`Error::InvariantViolation`] if the post-transfer balance does not match accounting.
   */
  create_quest: ({sponsor, token, reward_per_pass, max_winners, pass_threshold, answer_commit, deadline, verifier}: {sponsor: string, token: string, reward_per_pass: i128, max_winners: u32, pass_threshold: u32, answer_commit: Buffer, deadline: u64, verifier: string}, options?: MethodOptions) => Promise<AssembledTransaction<Result<u64>>>

  /**
   * Construct and simulate a submit_result transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Records a player's verified trivia score for `quest_id`.
   * 
   * May be called at most once per `(quest_id, player)` strictly before
   * `quest.deadline`. When `score >= quest.pass_threshold` and
   * `quest.winners_reserved < quest.max_winners`, one `reward_per_pass` is
   * reserved from `remaining_pool` into `unclaimed_owed` for this player.
   * Extra passing submissions after `max_winners` slots are reserved are
   * recorded on-chain with `reserved = false` and cannot claim.
   * 
   * # Authorization
   * Requires `quest.verifier` authorization.
   * 
   * # Errors
   * - [`Error::QuestNotFound`] if `quest_id` does not exist.
   * - [`Error::DeadlinePassed`] if `current timestamp >= quest.deadline`.
   * - [`Error::AlreadySubmitted`] if `player` already has a recorded score.
   */
  submit_result: ({quest_id, player, score}: {quest_id: u64, player: string, score: u32}, options?: MethodOptions) => Promise<AssembledTransaction<Result<void>>>

  /**
   * Construct and simulate a get_submission transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Returns a player's [`Submission`] for `quest_id`, if one has been posted.
   */
  get_submission: ({quest_id, player}: {quest_id: u64, player: string}, options?: MethodOptions) => Promise<AssembledTransaction<Option<Submission>>>

  /**
   * Construct and simulate a get_token_accounting transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Returns aggregate remaining pool and unclaimed owed totals for `token`.
   */
  get_token_accounting: ({token}: {token: string}, options?: MethodOptions) => Promise<AssembledTransaction<TokenAccounting>>

}
export class Client extends ContractClient {
  static async deploy<T = Client>(
    /** Options for initializing a Client as well as for calling a method, with extras specific to deploying. */
    options: MethodOptions &
      Omit<ContractClientOptions, "contractId"> & {
        /** The hash of the Wasm blob, which must already be installed on-chain. */
        wasmHash: Buffer | string;
        /** Salt used to generate the contract's ID. Passed through to {@link Operation.createCustomContract}. Default: random. */
        salt?: Buffer | Uint8Array;
        /** The format used to decode `wasmHash`, if it's provided as a string. */
        format?: "hex" | "base64";
      }
  ): Promise<AssembledTransaction<T>> {
    return ContractClient.deploy(null, options)
  }
  constructor(public readonly options: ContractClientOptions) {
    super(
      new ContractSpec([ "AAAAAAAAAtpQYXlzIHRoZSBmaXhlZCBxdWVzdCByZXdhcmQgdG8gYSBwYXNzaW5nLCByZXNlcnZlZCBgcGxheWVyYC4KClJlcXVpcmVzIGBzdWJtaXNzaW9uLnNjb3JlID49IHF1ZXN0LnBhc3NfdGhyZXNob2xkYCwgYHN1Ym1pc3Npb24ucmVzZXJ2ZWRgLAphbmQgYHF1ZXN0Lndpbm5lcnNfY2xhaW1lZCA8IHF1ZXN0Lm1heF93aW5uZXJzYC4gUmVzZXJ2ZWQgd2lubmVycyBtYXkgY2xhaW0KZWl0aGVyIGJlZm9yZSBvciBhZnRlciB0aGUgZGVhZGxpbmUgKGV2ZW4gYWZ0ZXIgdGhlIHNwb25zb3IgcmVjbGFpbXMKdW5jb21taXR0ZWQgZnVuZHMpLgoKIyBBdXRob3JpemF0aW9uClJlcXVpcmVzIGBwbGF5ZXJgIGF1dGhvcml6YXRpb24uCgojIEVycm9ycwotIFtgRXJyb3I6OlF1ZXN0Tm90Rm91bmRgXSBpZiBgcXVlc3RfaWRgIGRvZXMgbm90IGV4aXN0LgotIFtgRXJyb3I6OlN1Ym1pc3Npb25Ob3RGb3VuZGBdIGlmIG5vIHNjb3JlIHdhcyBzdWJtaXR0ZWQgZm9yIGBwbGF5ZXJgLgotIFtgRXJyb3I6OkFscmVhZHlDbGFpbWVkYF0gaWYgYHBsYXllcmAgaGFzIGFscmVhZHkgY2xhaW1lZC4KLSBbYEVycm9yOjpTY29yZUJlbG93VGhyZXNob2xkYF0gaWYgYHN1Ym1pc3Npb24uc2NvcmUgPCBxdWVzdC5wYXNzX3RocmVzaG9sZGAuCi0gW2BFcnJvcjo6TWF4V2lubmVyc1JlYWNoZWRgXSBpZiB0aGUgcGxheWVyIHdhcyBub3QgcmVzZXJ2ZWQgb3IgYHdpbm5lcnNfY2xhaW1lZCA+PSBtYXhfd2lubmVyc2AuAAAAAAAFY2xhaW0AAAAAAAACAAAAAAAAAAhxdWVzdF9pZAAAAAYAAAAAAAAABnBsYXllcgAAAAAAEwAAAAEAAAPpAAAACwAAB9AAAAAFRXJyb3IAAAA=",
        "AAAAAAAAAmhSZXZlYWxzIGFuZCB2ZXJpZmllcyB0aGUgY29tbWl0dGVkIGFuc3dlciBrZXkgYXQgb3IgYWZ0ZXIgYHF1ZXN0LmRlYWRsaW5lYC4KCkNvbXB1dGVzIGBzaGEyNTYoYW5zd2VycyB8fCBzYWx0KWAgYW5kIGNoZWNrcyBpdCBhZ2FpbnN0IGBxdWVzdC5hbnN3ZXJfY29tbWl0YC4KQmVjYXVzZSB0aGUgcHJlaW1hZ2UgaXRzZWxmIGlzIGNyeXB0b2dyYXBoaWNhbGx5IGF1dGhlbnRpY2F0ZWQgYnkgU0hBLTI1NiwKYW55IGNhbGxlciBob2xkaW5nIGAoYW5zd2Vycywgc2FsdClgIG1heSBwdWJsaXNoIHRoZSByZXZlYWwgb25jZSB0aGUKZGVhZGxpbmUgaGFzIGJlZW4gcmVhY2hlZC4KCiMgRXJyb3JzCi0gW2BFcnJvcjo6UXVlc3ROb3RGb3VuZGBdIGlmIGBxdWVzdF9pZGAgZG9lcyBub3QgZXhpc3QuCi0gW2BFcnJvcjo6RGVhZGxpbmVOb3RSZWFjaGVkYF0gaWYgYGN1cnJlbnQgdGltZXN0YW1wIDwgcXVlc3QuZGVhZGxpbmVgLgotIFtgRXJyb3I6OkFscmVhZHlSZXZlYWxlZGBdIGlmIHRoZSBhbnN3ZXIga2V5IHdhcyBhbHJlYWR5IHJldmVhbGVkLgotIFtgRXJyb3I6OkludmFsaWRSZXZlYWxgXSBpZiBgc2hhMjU2KGFuc3dlcnMgfHwgc2FsdCkgIT0gcXVlc3QuYW5zd2VyX2NvbW1pdGAuAAAABnJldmVhbAAAAAAAAwAAAAAAAAAIcXVlc3RfaWQAAAAGAAAAAAAAAAdhbnN3ZXJzAAAAAA4AAAAAAAAABHNhbHQAAAAOAAAAAQAAA+kAAAACAAAH0AAAAAVFcnJvcgAAAA==",
        "AAAAAAAAAh9SZXR1cm5zIHVuY29tbWl0dGVkIGByZW1haW5pbmdfcG9vbGAgdG9rZW5zIHRvIGBxdWVzdC5zcG9uc29yYCBhdCBvcgphZnRlciBgcXVlc3QuZGVhZGxpbmVgLgoKRnVuZHMgcmVzZXJ2ZWQgaW4gYHVuY2xhaW1lZF9vd2VkYCBmb3IgcGFzc2luZyBwbGF5ZXJzIHdobyBoYXZlIG5vdCB5ZXQKY2xhaW1lZCByZW1haW4gc2FmZWx5IGhlbGQgaW4gdGhlIGNvbnRyYWN0LgoKIyBBdXRob3JpemF0aW9uClJlcXVpcmVzIGBxdWVzdC5zcG9uc29yYCBhdXRob3JpemF0aW9uLgoKIyBFcnJvcnMKLSBbYEVycm9yOjpRdWVzdE5vdEZvdW5kYF0gaWYgYHF1ZXN0X2lkYCBkb2VzIG5vdCBleGlzdC4KLSBbYEVycm9yOjpEZWFkbGluZU5vdFJlYWNoZWRgXSBpZiBgY3VycmVudCB0aW1lc3RhbXAgPCBxdWVzdC5kZWFkbGluZWAuCi0gW2BFcnJvcjo6QWxyZWFkeVJlY2xhaW1lZGBdIGlmIHRoZSBzcG9uc29yIGFscmVhZHkgcmVjbGFpbWVkIHRoaXMgcXVlc3QuCi0gW2BFcnJvcjo6Tm90aGluZ1RvUmVjbGFpbWBdIGlmIGBxdWVzdC5yZW1haW5pbmdfcG9vbCA9PSAwYC4AAAAAB3JlY2xhaW0AAAAAAQAAAAAAAAAIcXVlc3RfaWQAAAAGAAAAAQAAA+kAAAALAAAH0AAAAAVFcnJvcgAAAA==",
        "AAAAAAAAAEpSZXR1cm5zIHRoZSBzdG9yZWQgW2BRdWVzdGBdIG1ldGFkYXRhIGFuZCBhY2NvdW50aW5nIHN0YXRlIGZvciBgcXVlc3RfaWRgLgAAAAAACWdldF9xdWVzdAAAAAAAAAEAAAAAAAAACHF1ZXN0X2lkAAAABgAAAAEAAAPoAAAH0AAAAAVRdWVzdAAAAA==",
        "AAAAAAAAAEJSZXR1cm5zIHRoZSByZXZlYWxlZCBbYEFuc3dlclJldmVhbGBdIGZvciBgcXVlc3RfaWRgLCBpZiByZXZlYWxlZC4AAAAAAApnZXRfcmV2ZWFsAAAAAAABAAAAAAAAAAhxdWVzdF9pZAAAAAYAAAABAAAD6AAAB9AAAAAMQW5zd2VyUmV2ZWFs",
        "AAAAAAAAACtSZXR1cm5zIHRoZSB0b3RhbCBudW1iZXIgb2YgcXVlc3RzIGNyZWF0ZWQuAAAAAAtxdWVzdF9jb3VudAAAAAAAAAAAAQAAAAY=",
        "AAAAAAAAAmdDcmVhdGVzIGEgbmV3IHRyaXZpYSBxdWVzdCBhbmQgdHJhbnNmZXJzIGByZXdhcmRfcGVyX3Bhc3MgKiBtYXhfd2lubmVyc2AKdG9rZW5zIGZyb20gYHNwb25zb3JgIGludG8gdGhlIGNvbnRyYWN0LgoKIyBBdXRob3JpemF0aW9uClJlcXVpcmVzIGBzcG9uc29yYCBhdXRob3JpemF0aW9uIChpbmNsdWRpbmcgZm9yIHRoZSB0b2tlbiB0cmFuc2ZlcikuCgojIEVycm9ycwotIFtgRXJyb3I6OkludmFsaWRSZXdhcmRgXSBpZiBgcmV3YXJkX3Blcl9wYXNzIDw9IDBgLgotIFtgRXJyb3I6OkludmFsaWRNYXhXaW5uZXJzYF0gaWYgYG1heF93aW5uZXJzID09IDBgLgotIFtgRXJyb3I6OkludmFsaWRQYXNzVGhyZXNob2xkYF0gaWYgYHBhc3NfdGhyZXNob2xkID09IDBgLgotIFtgRXJyb3I6OkludmFsaWREZWFkbGluZWBdIGlmIGBkZWFkbGluZSA8PSBjdXJyZW50IGxlZGdlciB0aW1lc3RhbXBgLgotIFtgRXJyb3I6OkFyaXRobWV0aWNPdmVyZmxvd2BdIGlmIGByZXdhcmRfcGVyX3Bhc3MgKiBtYXhfd2lubmVyc2Agb3ZlcmZsb3dzLgotIFtgRXJyb3I6OkludmFyaWFudFZpb2xhdGlvbmBdIGlmIHRoZSBwb3N0LXRyYW5zZmVyIGJhbGFuY2UgZG9lcyBub3QgbWF0Y2ggYWNjb3VudGluZy4AAAAADGNyZWF0ZV9xdWVzdAAAAAgAAAAAAAAAB3Nwb25zb3IAAAAAEwAAAAAAAAAFdG9rZW4AAAAAAAATAAAAAAAAAA9yZXdhcmRfcGVyX3Bhc3MAAAAACwAAAAAAAAALbWF4X3dpbm5lcnMAAAAABAAAAAAAAAAOcGFzc190aHJlc2hvbGQAAAAAAAQAAAAAAAAADWFuc3dlcl9jb21taXQAAAAAAAPuAAAAIAAAAAAAAAAIZGVhZGxpbmUAAAAGAAAAAAAAAAh2ZXJpZmllcgAAABMAAAABAAAD6QAAAAYAAAfQAAAABUVycm9yAAAA",
        "AAAAAAAAAtFSZWNvcmRzIGEgcGxheWVyJ3MgdmVyaWZpZWQgdHJpdmlhIHNjb3JlIGZvciBgcXVlc3RfaWRgLgoKTWF5IGJlIGNhbGxlZCBhdCBtb3N0IG9uY2UgcGVyIGAocXVlc3RfaWQsIHBsYXllcilgIHN0cmljdGx5IGJlZm9yZQpgcXVlc3QuZGVhZGxpbmVgLiBXaGVuIGBzY29yZSA+PSBxdWVzdC5wYXNzX3RocmVzaG9sZGAgYW5kCmBxdWVzdC53aW5uZXJzX3Jlc2VydmVkIDwgcXVlc3QubWF4X3dpbm5lcnNgLCBvbmUgYHJld2FyZF9wZXJfcGFzc2AgaXMKcmVzZXJ2ZWQgZnJvbSBgcmVtYWluaW5nX3Bvb2xgIGludG8gYHVuY2xhaW1lZF9vd2VkYCBmb3IgdGhpcyBwbGF5ZXIuCkV4dHJhIHBhc3Npbmcgc3VibWlzc2lvbnMgYWZ0ZXIgYG1heF93aW5uZXJzYCBzbG90cyBhcmUgcmVzZXJ2ZWQgYXJlCnJlY29yZGVkIG9uLWNoYWluIHdpdGggYHJlc2VydmVkID0gZmFsc2VgIGFuZCBjYW5ub3QgY2xhaW0uCgojIEF1dGhvcml6YXRpb24KUmVxdWlyZXMgYHF1ZXN0LnZlcmlmaWVyYCBhdXRob3JpemF0aW9uLgoKIyBFcnJvcnMKLSBbYEVycm9yOjpRdWVzdE5vdEZvdW5kYF0gaWYgYHF1ZXN0X2lkYCBkb2VzIG5vdCBleGlzdC4KLSBbYEVycm9yOjpEZWFkbGluZVBhc3NlZGBdIGlmIGBjdXJyZW50IHRpbWVzdGFtcCA+PSBxdWVzdC5kZWFkbGluZWAuCi0gW2BFcnJvcjo6QWxyZWFkeVN1Ym1pdHRlZGBdIGlmIGBwbGF5ZXJgIGFscmVhZHkgaGFzIGEgcmVjb3JkZWQgc2NvcmUuAAAAAAAADXN1Ym1pdF9yZXN1bHQAAAAAAAADAAAAAAAAAAhxdWVzdF9pZAAAAAYAAAAAAAAABnBsYXllcgAAAAAAEwAAAAAAAAAFc2NvcmUAAAAAAAAEAAAAAQAAA+kAAAACAAAH0AAAAAVFcnJvcgAAAA==",
        "AAAAAAAAAElSZXR1cm5zIGEgcGxheWVyJ3MgW2BTdWJtaXNzaW9uYF0gZm9yIGBxdWVzdF9pZGAsIGlmIG9uZSBoYXMgYmVlbiBwb3N0ZWQuAAAAAAAADmdldF9zdWJtaXNzaW9uAAAAAAACAAAAAAAAAAhxdWVzdF9pZAAAAAYAAAAAAAAABnBsYXllcgAAAAAAEwAAAAEAAAPoAAAH0AAAAApTdWJtaXNzaW9uAAA=",
        "AAAAAAAAAEdSZXR1cm5zIGFnZ3JlZ2F0ZSByZW1haW5pbmcgcG9vbCBhbmQgdW5jbGFpbWVkIG93ZWQgdG90YWxzIGZvciBgdG9rZW5gLgAAAAAUZ2V0X3Rva2VuX2FjY291bnRpbmcAAAABAAAAAAAAAAV0b2tlbgAAAAAAABMAAAABAAAH0AAAAA9Ub2tlbkFjY291bnRpbmcA",
        "AAAAAQAAAENQZXJzaXN0ZW50IG1ldGFkYXRhIGFuZCBhY2NvdW50aW5nIHN0YXRlIGZvciBhIHNpbmdsZSB0cml2aWEgcXVlc3QuAAAAAAAAAAAFUXVlc3QAAAAAAAAPAAAAP1NIQS0yNTYgY29tbWl0bWVudCBgc2hhMjU2KGFuc3dlcnMgfHwgc2FsdClgIG9mIHRoZSBhbnN3ZXIga2V5LgAAAAANYW5zd2VyX2NvbW1pdAAAAAAAA+4AAAAgAAAAU0xlZGdlciB0aW1lc3RhbXAgKFVuaXggc2Vjb25kcykgYXQgd2hpY2ggc3VibWlzc2lvbnMgY2xvc2UgYW5kIHJldmVhbC9yZWNsYWltIG9wZW4uAAAAAAhkZWFkbGluZQAAAAYAAAAgVW5pcXVlIGlkZW50aWZpZXIgZm9yIHRoZSBxdWVzdC4AAAACaWQAAAAAAAYAAAAwTWF4aW11bSBudW1iZXIgb2Ygd2lubmVycyB3aG8gbWF5IGNsYWltIHJld2FyZHMuAAAAC21heF93aW5uZXJzAAAAAAQAAAAvTWluaW11bSBzY29yZSByZXF1aXJlZCB0byBxdWFsaWZ5IGZvciBhIHJld2FyZC4AAAAADnBhc3NfdGhyZXNob2xkAAAAAAAEAAAAR1doZXRoZXIgdGhlIHNwb25zb3IgaGFzIHJlY2xhaW1lZCB1bmNvbW1pdHRlZCBmdW5kcyBhZnRlciB0aGUgZGVhZGxpbmUuAAAAAAlyZWNsYWltZWQAAAAAAAABAAAAT1VuY29tbWl0dGVkIHByaXplIHBvb2wgZnVuZHMgbm90IHlldCByZXNlcnZlZCBmb3IgcGFzc2luZyBwbGF5ZXJzIG9yIHJlY2xhaW1lZC4AAAAADnJlbWFpbmluZ19wb29sAAAAAAALAAAAP1doZXRoZXIgdGhlIGFuc3dlciBrZXkgaGFzIGJlZW4gcmV2ZWFsZWQgYW5kIHZlcmlmaWVkIG9uLWNoYWluLgAAAAAIcmV2ZWFsZWQAAAABAAAAK0ZpeGVkIHRva2VuIHBheW91dCBmb3IgZWFjaCBwYXNzaW5nIHdpbm5lci4AAAAAD3Jld2FyZF9wZXJfcGFzcwAAAAALAAAARFNwb25zb3Igd2hvIGZ1bmRlZCB0aGUgcHJpemUgcG9vbCBhbmQgbWF5IHJlY2xhaW0gdW5jb21taXR0ZWQgZnVuZHMuAAAAB3Nwb25zb3IAAAAAEwAAADdTQUMgb3IgU29yb2JhbiB0b2tlbiBjb250cmFjdCBhZGRyZXNzIHVzZWQgZm9yIHBheW91dHMuAAAAAAV0b2tlbgAAAAAAABMAAABKRnVuZHMgcmVzZXJ2ZWQgZm9yIHBhc3NpbmcgcGxheWVycyB3aG8gaGF2ZSBub3QgeWV0IGNsYWltZWQgdGhlaXIgcmV3YXJkcy4AAAAAAA51bmNsYWltZWRfb3dlZAAAAAAACwAAAEZBdXRob3JpemVkIGJhY2tlbmQgdmVyaWZpZXIgYWRkcmVzcyBwZXJtaXR0ZWQgdG8gc3VibWl0IHBsYXllciBzY29yZXMuAAAAAAAIdmVyaWZpZXIAAAATAAAAMk51bWJlciBvZiBwbGF5ZXJzIHdobyBoYXZlIGNsYWltZWQgcmV3YXJkcyBzbyBmYXIuAAAAAAAPd2lubmVyc19jbGFpbWVkAAAAAAQAAABWTnVtYmVyIG9mIHBhc3NpbmcgcGxheWVycyB3aG8gZWFybmVkIGEgcmVzZXJ2ZWQgd2lubmVyIHNsb3QgKGNhcHBlZCBhdCBgbWF4X3dpbm5lcnNgKS4AAAAAABB3aW5uZXJzX3Jlc2VydmVkAAAABA==",
        "AAAAAQAAAC9SZWNvcmRlZCByZXN1bHQgZm9yIGEgc2luZ2xlIHBsYXllciBpbiBhIHF1ZXN0LgAAAAAAAAAAClN1Ym1pc3Npb24AAAAAAAMAAAA1V2hldGhlciB0aGlzIHBsYXllciBoYXMgYWxyZWFkeSBjbGFpbWVkIHRoZWlyIHJld2FyZC4AAAAAAAAHY2xhaW1lZAAAAAABAAAARVdoZXRoZXIgdGhpcyBwbGF5ZXIgZWFybmVkIGEgcmVzZXJ2ZWQgd2lubmVyIHNsb3QgYXQgc3VibWlzc2lvbiB0aW1lLgAAAAAAAAhyZXNlcnZlZAAAAAEAAAAlU2NvcmUgcG9zdGVkIGJ5IHRoZSBxdWVzdCdzIHZlcmlmaWVyLgAAAAAAAAVzY29yZQAAAAAAAAQ=",
        "AAAAAQAAAEBSZXZlYWxlZCBhbnN3ZXIga2V5IHByZWltYWdlIHN0b3JlZCBvbi1jaGFpbiBhZnRlciB0aGUgZGVhZGxpbmUuAAAAAAAAAAxBbnN3ZXJSZXZlYWwAAAACAAAAJkNhbm9uaWNhbCBzZXJpYWxpemVkIGFuc3dlciBrZXkgYnl0ZXMuAAAAAAAHYW5zd2VycwAAAAAOAAAAQkNvbW1pdG1lbnQgc2FsdCBieXRlcyBjb25jYXRlbmF0ZWQgYWZ0ZXIgYGFuc3dlcnNgIGJlZm9yZSBoYXNoaW5nLgAAAAAABHNhbHQAAAAO",
        "AAAAAQAAALlBZ2dyZWdhdGUgcGVyLXRva2VuIGxpYWJpbGl0aWVzIHRyYWNrZWQgYWNyb3NzIGFsbCBxdWVzdHMuCgpUaGUgY29udHJhY3QgZW5mb3JjZXMgdGhlIGRvbmF0aW9uLXNhZmUgaW52YXJpYW50OgpgdG9rZW4uYmFsYW5jZShjb250cmFjdCkgPj0gdG90YWxfcmVtYWluaW5nX3Bvb2xzICsgdG90YWxfdW5jbGFpbWVkX293ZWRgLgAAAAAAAAAAAAAPVG9rZW5BY2NvdW50aW5nAAAAAAIAAABCU3VtIG9mIGBRdWVzdDo6cmVtYWluaW5nX3Bvb2xgIGFjcm9zcyBhbGwgcXVlc3RzIHVzaW5nIHRoaXMgdG9rZW4uAAAAAAAVdG90YWxfcmVtYWluaW5nX3Bvb2xzAAAAAAAACwAAAEJTdW0gb2YgYFF1ZXN0Ojp1bmNsYWltZWRfb3dlZGAgYWNyb3NzIGFsbCBxdWVzdHMgdXNpbmcgdGhpcyB0b2tlbi4AAAAAABR0b3RhbF91bmNsYWltZWRfb3dlZAAAAAs=",
        "AAAABAAAAC9FcnJvcnMgZW1pdHRlZCBieSB0aGUgUXVlc3RhciBTb3JvYmFuIGNvbnRyYWN0LgAAAAAAAAAABUVycm9yAAAAAAAAEgAAADVgcmV3YXJkX3Blcl9wYXNzYCBtdXN0IGJlIHN0cmljdGx5IGdyZWF0ZXIgdGhhbiB6ZXJvLgAAAAAAAA1JbnZhbGlkUmV3YXJkAAAAAAAAAQAAACFgbWF4X3dpbm5lcnNgIG11c3QgYmUgYXQgbGVhc3QgMS4AAAAAAAARSW52YWxpZE1heFdpbm5lcnMAAAAAAAACAAAAJGBwYXNzX3RocmVzaG9sZGAgbXVzdCBiZSBhdCBsZWFzdCAxLgAAABRJbnZhbGlkUGFzc1RocmVzaG9sZAAAAAMAAABGYGRlYWRsaW5lYCBtdXN0IGJlIHN0cmljdGx5IGdyZWF0ZXIgdGhhbiB0aGUgY3VycmVudCBsZWRnZXIgdGltZXN0YW1wLgAAAAAAD0ludmFsaWREZWFkbGluZQAAAAAEAAAAMkNoZWNrZWQgYXJpdGhtZXRpYyBvdmVyZmxvdyBvciB1bmRlcmZsb3cgb2NjdXJyZWQuAAAAAAASQXJpdGhtZXRpY092ZXJmbG93AAAAAAAFAAAALU5vIHF1ZXN0IGV4aXN0cyBmb3IgdGhlIHJlcXVlc3RlZCBgcXVlc3RfaWRgLgAAAAAAAA1RdWVzdE5vdEZvdW5kAAAAAAAABgAAADlUaGUgcXVlc3QgZGVhZGxpbmUgaGFzIHBhc3NlZCBhbmQgc3VibWlzc2lvbnMgYXJlIGNsb3NlZC4AAAAAAAAORGVhZGxpbmVQYXNzZWQAAAAAAAcAAAAsVGhlIHF1ZXN0IGRlYWRsaW5lIGhhcyBub3QgeWV0IGJlZW4gcmVhY2hlZC4AAAASRGVhZGxpbmVOb3RSZWFjaGVkAAAAAAAIAAAAPkEgcmVzdWx0IGhhcyBhbHJlYWR5IGJlZW4gc3VibWl0dGVkIGZvciB0aGlzIHBsYXllciBhbmQgcXVlc3QuAAAAAAAQQWxyZWFkeVN1Ym1pdHRlZAAAAAkAAAAvTm8gc3VibWlzc2lvbiBleGlzdHMgZm9yIHRoaXMgcGxheWVyIGFuZCBxdWVzdC4AAAAAElN1Ym1pc3Npb25Ob3RGb3VuZAAAAAAACgAAAD1UaGUgcGxheWVyJ3Mgc2NvcmUgZGlkIG5vdCBtZWV0IHRoZSBxdWVzdCdzIGBwYXNzX3RocmVzaG9sZGAuAAAAAAAAE1Njb3JlQmVsb3dUaHJlc2hvbGQAAAAACwAAAE1BbGwgd2lubmVyIHJld2FyZCBzbG90cyBmb3IgdGhpcyBxdWVzdCBoYXZlIGFscmVhZHkgYmVlbiByZXNlcnZlZCBvciBjbGFpbWVkLgAAAAAAABFNYXhXaW5uZXJzUmVhY2hlZAAAAAAAAAwAAAA7VGhlIHBsYXllciBoYXMgYWxyZWFkeSBjbGFpbWVkIHRoZWlyIHJld2FyZCBmb3IgdGhpcyBxdWVzdC4AAAAADkFscmVhZHlDbGFpbWVkAAAAAAANAAAAOFRoZSBhbnN3ZXIga2V5IGZvciB0aGlzIHF1ZXN0IGhhcyBhbHJlYWR5IGJlZW4gcmV2ZWFsZWQuAAAAD0FscmVhZHlSZXZlYWxlZAAAAAAOAAAARmBzaGEyNTYoYW5zd2VycyB8fCBzYWx0KWAgZGlkIG5vdCBtYXRjaCB0aGUgY29tbWl0dGVkIGBhbnN3ZXJfY29tbWl0YC4AAAAAAA1JbnZhbGlkUmV2ZWFsAAAAAAAADwAAAD1VbmNvbW1pdHRlZCBmdW5kcyBmb3IgdGhpcyBxdWVzdCBoYXZlIGFscmVhZHkgYmVlbiByZWNsYWltZWQuAAAAAAAAEEFscmVhZHlSZWNsYWltZWQAAAAQAAAAQlRoZXJlIGFyZSBubyB1bmNvbW1pdHRlZCBmdW5kcyBsZWZ0IGluIHRoZSBxdWVzdCdzIHJlbWFpbmluZyBwb29sLgAAAAAAEE5vdGhpbmdUb1JlY2xhaW0AAAARAAAAYENvbnRyYWN0IHRva2VuIGJhbGFuY2UgZmVsbCBiZWxvdyBsaWFiaWxpdGllcyBvciBhIHRyYW5zZmVyIGRlbHRhIGRpZCBub3QgbWF0Y2ggZXhwZWN0ZWQgYW1vdW50LgAAABJJbnZhcmlhbnRWaW9sYXRpb24AAAAAABI=",
        "AAAABQAAADxFbWl0dGVkIHdoZW4gYSBzcG9uc29yIGNyZWF0ZXMgYW5kIGZ1bmRzIGEgbmV3IHRyaXZpYSBxdWVzdC4AAAAAAAAADFF1ZXN0Q3JlYXRlZAAAAAIAAAAHcXVlc3RhcgAAAAAHY3JlYXRlZAAAAAAKAAAAAAAAAAhxdWVzdF9pZAAAAAYAAAABAAAAAAAAAAdzcG9uc29yAAAAABMAAAAAAAAAAAAAAAV0b2tlbgAAAAAAABMAAAAAAAAAAAAAAA9yZXdhcmRfcGVyX3Bhc3MAAAAACwAAAAAAAAAAAAAAC21heF93aW5uZXJzAAAAAAQAAAAAAAAAAAAAAA5wYXNzX3RocmVzaG9sZAAAAAAABAAAAAAAAAAAAAAADWFuc3dlcl9jb21taXQAAAAAAAPuAAAAIAAAAAAAAAAAAAAACGRlYWRsaW5lAAAABgAAAAAAAAAAAAAACHZlcmlmaWVyAAAAEwAAAAAAAAAAAAAACnRvdGFsX3Bvb2wAAAAAAAsAAAAAAAAAAg==",
        "AAAABQAAAD5FbWl0dGVkIHdoZW4gYSBwYXNzaW5nIHBsYXllciBjbGFpbXMgdGhlaXIgZml4ZWQgcXVlc3QgcmV3YXJkLgAAAAAAAAAAAA1SZXdhcmRDbGFpbWVkAAAAAAAAAgAAAAdxdWVzdGFyAAAAAAdjbGFpbWVkAAAAAAMAAAAAAAAACHF1ZXN0X2lkAAAABgAAAAEAAAAAAAAABnBsYXllcgAAAAAAEwAAAAEAAAAAAAAABmFtb3VudAAAAAAACwAAAAAAAAAC",
        "AAAABQAAAEVFbWl0dGVkIHdoZW4gYSBzcG9uc29yIHJlY2xhaW1zIHVuY29tbWl0dGVkIGZ1bmRzIGFmdGVyIHRoZSBkZWFkbGluZS4AAAAAAAAAAAAADkZ1bmRzUmVjbGFpbWVkAAAAAAACAAAAB3F1ZXN0YXIAAAAACXJlY2xhaW1lZAAAAAAAAAMAAAAAAAAACHF1ZXN0X2lkAAAABgAAAAEAAAAAAAAAB3Nwb25zb3IAAAAAEwAAAAEAAAAAAAAABmFtb3VudAAAAAAACwAAAAAAAAAC",
        "AAAABQAAAFBFbWl0dGVkIHdoZW4gdGhlIGFuc3dlciBrZXkgYW5kIHNhbHQgYXJlIHZlcmlmaWVkIGFuZCBzdG9yZWQgYWZ0ZXIgdGhlIGRlYWRsaW5lLgAAAAAAAAAPQW5zd2Vyc1JldmVhbGVkAAAAAAIAAAAHcXVlc3RhcgAAAAAIcmV2ZWFsZWQAAAACAAAAAAAAAAhxdWVzdF9pZAAAAAYAAAABAAAAAAAAAA1hbnN3ZXJfY29tbWl0AAAAAAAD7gAAACAAAAAAAAAAAg==",
        "AAAABQAAAEJFbWl0dGVkIHdoZW4gdGhlIHF1ZXN0IHZlcmlmaWVyIHJlY29yZHMgYSBwbGF5ZXIncyBzY29yZSBvbi1jaGFpbi4AAAAAAAAAAAAPUmVzdWx0U3VibWl0dGVkAAAAAAIAAAAHcXVlc3RhcgAAAAAGcmVzdWx0AAAAAAAFAAAAAAAAAAhxdWVzdF9pZAAAAAYAAAABAAAAAAAAAAZwbGF5ZXIAAAAAABMAAAABAAAAAAAAAAVzY29yZQAAAAAAAAQAAAAAAAAAAAAAAAZwYXNzZWQAAAAAAAEAAAAAAAAAAAAAAAhyZXNlcnZlZAAAAAEAAAAAAAAAAg==" ]),
      options
    )
  }
  public readonly fromJSON = {
    claim: this.txFromJSON<Result<i128>>,
        reveal: this.txFromJSON<Result<void>>,
        reclaim: this.txFromJSON<Result<i128>>,
        get_quest: this.txFromJSON<Option<Quest>>,
        get_reveal: this.txFromJSON<Option<AnswerReveal>>,
        quest_count: this.txFromJSON<u64>,
        create_quest: this.txFromJSON<Result<u64>>,
        submit_result: this.txFromJSON<Result<void>>,
        get_submission: this.txFromJSON<Option<Submission>>,
        get_token_accounting: this.txFromJSON<TokenAccounting>
  }
}