use soroban_sdk::{contractevent, Address, BytesN};

/// Emitted when a player stakes into a new trivia round.
#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct RoundOpened {
    #[topic]
    pub round_id: u64,
    #[topic]
    pub player: Address,
    pub token: Address,
    pub stake: i128,
    pub max_payout: i128,
    pub created_at: u64,
}

/// Emitted when the verifier commits the SHA-256 hash of `(round_id, questions, answers, salt)` on-chain.
#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct RoundCommitted {
    #[topic]
    pub round_id: u64,
    pub hash: BytesN<32>,
}

/// Emitted when the verifier resolves an open round before timeout.
#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct RoundResolved {
    #[topic]
    pub round_id: u64,
    #[topic]
    pub player: Address,
    pub token: Address,
    pub score: u32,
    pub won: bool,
    pub payout: i128,
    pub released_to_pool: i128,
}

/// Emitted when a player reclaims 100% of their stake after the 7,200-second timeout.
#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct RoundTimedOut {
    #[topic]
    pub round_id: u64,
    #[topic]
    pub player: Address,
    pub token: Address,
    pub refund: i128,
    pub released_to_pool: i128,
}

/// Emitted when a player withdraws their accumulated owed payouts for a token.
#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct PayoutWithdrawn {
    #[topic]
    pub player: Address,
    #[topic]
    pub token: Address,
    pub amount: i128,
}

/// Emitted when liquidity is deposited into the house pool for a token.
#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct PoolFunded {
    #[topic]
    pub funder: Address,
    #[topic]
    pub token: Address,
    pub amount: i128,
    pub new_pool: i128,
}

/// Emitted when the admin withdraws uncommitted liquidity from the house pool.
#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct PoolWithdrawn {
    #[topic]
    pub admin: Address,
    #[topic]
    pub token: Address,
    pub amount: i128,
    pub new_pool: i128,
}

/// Emitted when the admin updates a token's staking configuration.
#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct TokenConfigUpdated {
    #[topic]
    pub token: Address,
    pub allowed: bool,
    pub min_stake: i128,
    pub max_stake: i128,
}

/// Emitted when the admin rotates the authorized backend verifier address.
#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct VerifierUpdated {
    #[topic]
    pub old_verifier: Address,
    #[topic]
    pub new_verifier: Address,
}
