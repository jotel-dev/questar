//! Typed error codes returned by the Questar contract.

use soroban_sdk::contracterror;

/// Errors emitted by the Questar Soroban contract.
#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq, PartialOrd, Ord)]
#[repr(u32)]
pub enum Error {
    /// `reward_per_pass` must be strictly greater than zero.
    InvalidReward = 1,
    /// `max_winners` must be at least 1.
    InvalidMaxWinners = 2,
    /// `pass_threshold` must be at least 1.
    InvalidPassThreshold = 3,
    /// `deadline` must be strictly greater than the current ledger timestamp.
    InvalidDeadline = 4,
    /// Checked arithmetic overflow or underflow occurred.
    ArithmeticOverflow = 5,
    /// No quest exists for the requested `quest_id`.
    QuestNotFound = 6,
    /// The quest deadline has passed and submissions are closed.
    DeadlinePassed = 7,
    /// The quest deadline has not yet been reached.
    DeadlineNotReached = 8,
    /// A result has already been submitted for this player and quest.
    AlreadySubmitted = 9,
    /// No submission exists for this player and quest.
    SubmissionNotFound = 10,
    /// The player's score did not meet the quest's `pass_threshold`.
    ScoreBelowThreshold = 11,
    /// All winner reward slots for this quest have already been reserved or claimed.
    MaxWinnersReached = 12,
    /// The player has already claimed their reward for this quest.
    AlreadyClaimed = 13,
    /// The answer key for this quest has already been revealed.
    AlreadyRevealed = 14,
    /// `sha256(answers || salt)` did not match the committed `answer_commit`.
    InvalidReveal = 15,
    /// Uncommitted funds for this quest have already been reclaimed.
    AlreadyReclaimed = 16,
    /// There are no uncommitted funds left in the quest's remaining pool.
    NothingToReclaim = 17,
    /// Contract token balance fell below liabilities or a transfer delta did not match expected amount.
    InvariantViolation = 18,
}
