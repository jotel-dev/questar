//! Typed Soroban contract events emitted by Questar.

use soroban_sdk::{contractevent, Address, BytesN};

/// Emitted when a sponsor creates and funds a new trivia quest.
#[contractevent(topics = ["questar", "created"])]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct QuestCreated {
    #[topic]
    pub quest_id: u64,
    pub sponsor: Address,
    pub token: Address,
    pub reward_per_pass: i128,
    pub max_winners: u32,
    pub pass_threshold: u32,
    pub answer_commit: BytesN<32>,
    pub deadline: u64,
    pub verifier: Address,
    pub total_pool: i128,
}

/// Emitted when the quest verifier records a player's score on-chain.
#[contractevent(topics = ["questar", "result"])]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct ResultSubmitted {
    #[topic]
    pub quest_id: u64,
    #[topic]
    pub player: Address,
    pub score: u32,
    pub passed: bool,
    pub reserved: bool,
}

/// Emitted when a passing player claims their fixed quest reward.
#[contractevent(topics = ["questar", "claimed"])]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct RewardClaimed {
    #[topic]
    pub quest_id: u64,
    #[topic]
    pub player: Address,
    pub amount: i128,
}

/// Emitted when the answer key and salt are verified and stored after the deadline.
#[contractevent(topics = ["questar", "revealed"])]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct AnswersRevealed {
    #[topic]
    pub quest_id: u64,
    pub answer_commit: BytesN<32>,
}

/// Emitted when a sponsor reclaims uncommitted funds after the deadline.
#[contractevent(topics = ["questar", "reclaimed"])]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct FundsReclaimed {
    #[topic]
    pub quest_id: u64,
    #[topic]
    pub sponsor: Address,
    pub amount: i128,
}
