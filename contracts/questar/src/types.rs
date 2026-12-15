//! On-chain data structures and storage keys for Questar.

use soroban_sdk::{contracttype, Address, Bytes, BytesN};

/// Storage keys for Questar persistent and instance state.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub enum DataKey {
    /// Monotonically increasing counter for assigning `quest_id` values.
    QuestCounter,
    /// Per-token aggregate accounting across all quests using that token.
    TokenAccounting(Address),
    /// Quest metadata and pool accounting keyed by `quest_id`.
    Quest(u64),
    /// A player's score submission keyed by `(quest_id, player)`.
    Submission(u64, Address),
    /// The revealed answer key and salt keyed by `quest_id`.
    Reveal(u64),
}

/// Persistent metadata and accounting state for a single trivia quest.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Quest {
    /// Unique identifier for the quest.
    pub id: u64,
    /// Sponsor who funded the prize pool and may reclaim uncommitted funds.
    pub sponsor: Address,
    /// SAC or Soroban token contract address used for payouts.
    pub token: Address,
    /// Fixed token payout for each passing winner.
    pub reward_per_pass: i128,
    /// Maximum number of winners who may claim rewards.
    pub max_winners: u32,
    /// Minimum score required to qualify for a reward.
    pub pass_threshold: u32,
    /// SHA-256 commitment `sha256(answers || salt)` of the answer key.
    pub answer_commit: BytesN<32>,
    /// Ledger timestamp (Unix seconds) at which submissions close and reveal/reclaim open.
    pub deadline: u64,
    /// Authorized backend verifier address permitted to submit player scores.
    pub verifier: Address,
    /// Number of players who have claimed rewards so far.
    pub winners_claimed: u32,
    /// Number of passing players who earned a reserved winner slot (capped at `max_winners`).
    pub winners_reserved: u32,
    /// Uncommitted prize pool funds not yet reserved for passing players or reclaimed.
    pub remaining_pool: i128,
    /// Funds reserved for passing players who have not yet claimed their rewards.
    pub unclaimed_owed: i128,
    /// Whether the answer key has been revealed and verified on-chain.
    pub revealed: bool,
    /// Whether the sponsor has reclaimed uncommitted funds after the deadline.
    pub reclaimed: bool,
}

/// Recorded result for a single player in a quest.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Submission {
    /// Score posted by the quest's verifier.
    pub score: u32,
    /// Whether this player earned a reserved winner slot at submission time.
    pub reserved: bool,
    /// Whether this player has already claimed their reward.
    pub claimed: bool,
}

/// Revealed answer key preimage stored on-chain after the deadline.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct AnswerReveal {
    /// Canonical serialized answer key bytes.
    pub answers: Bytes,
    /// Commitment salt bytes concatenated after `answers` before hashing.
    pub salt: Bytes,
}

/// Aggregate per-token liabilities tracked across all quests.
///
/// The contract enforces the donation-safe invariant:
/// `token.balance(contract) >= total_remaining_pools + total_unclaimed_owed`.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct TokenAccounting {
    /// Sum of `Quest::remaining_pool` across all quests using this token.
    pub total_remaining_pools: i128,
    /// Sum of `Quest::unclaimed_owed` across all quests using this token.
    pub total_unclaimed_owed: i128,
}
