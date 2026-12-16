use soroban_sdk::{contracttype, Address};

/// Mutually exclusive lifecycle states for a staked trivia round.
#[contracttype]
#[derive(Copy, Clone, Debug, Eq, PartialEq)]
#[repr(u32)]
pub enum RoundStatus {
    /// Stake is active and full `2.0x` max payout is locked.
    Open = 0,
    /// Verifier settled the round before the timeout deadline.
    Resolved = 1,
    /// Player reclaimed 100% of their stake at or after the 7,200-second timeout.
    TimedOut = 2,
}

/// Global configuration returned by [`crate::QuestarContract::get_config`].
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct ContractConfig {
    pub admin: Address,
    pub verifier: Address,
    pub timeout_seconds: u64,
}

/// Per-token staking policy controlled by the admin.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct TokenConfig {
    pub allowed: bool,
    pub min_stake: i128,
    pub max_stake: i128,
}

/// Per-token solvency accounting tracked in persistent storage.
///
/// Invariant enforced after every token-mutating entrypoint:
/// `token.balance(contract) >= pool + locked + owed`
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq, Default)]
pub struct TokenAccounting {
    /// Free house liquidity available to back new stakes or admin `withdraw_pool`.
    pub pool: i128,
    /// Total `2.0x` max-payout reserves locked across all currently `Open` rounds.
    pub locked: i128,
    /// Total resolved player payouts awaiting `withdraw`.
    pub owed: i128,
}

/// On-chain record of a staked trivia round.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Round {
    pub id: u64,
    pub player: Address,
    pub token: Address,
    pub stake: i128,
    pub max_payout: i128,
    pub created_at: u64,
    pub status: RoundStatus,
    pub score: u32,
    pub payout: i128,
    pub resolved_at: u64,
}
