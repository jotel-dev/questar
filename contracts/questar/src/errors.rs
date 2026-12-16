use soroban_sdk::contracterror;

/// Contract error codes returned by [`crate::QuestarContract`].
#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq, PartialOrd, Ord)]
#[repr(u32)]
pub enum Error {
    /// The contract has not been initialized.
    NotInitialized = 1,
    /// The requested token is not configured or is disabled for new stakes.
    TokenNotAllowed = 2,
    /// Token configuration bounds are invalid (e.g. `min_stake <= 0` or `max_stake < min_stake`).
    InvalidStakeLimits = 3,
    /// Amount must be strictly greater than zero.
    InvalidAmount = 4,
    /// Stake amount is below the token's configured `min_stake`.
    StakeBelowMin = 5,
    /// Stake amount exceeds the token's configured `max_stake`.
    StakeAboveMax = 6,
    /// The score is outside the valid range `0..=10`.
    InvalidScore = 7,
    /// The house pool lacks enough free liquidity to back the full `2.0x` max payout or withdrawal.
    InsufficientPoolLiquidity = 8,
    /// No round exists for the given `round_id`.
    RoundNotFound = 9,
    /// The round has already been resolved or refunded on timeout.
    RoundAlreadyClosed = 10,
    /// The round has reached or passed the 7,200-second timeout and can no longer be resolved.
    RoundExpired = 11,
    /// The 7,200-second timeout window has not elapsed yet.
    TimeoutNotReached = 12,
    /// The player has no owed balance to withdraw for the given token.
    NothingToWithdraw = 13,
    /// Checked arithmetic overflow or underflow occurred.
    ArithmeticOverflow = 14,
    /// On-chain token balance fell below `pool + locked + owed` or transfer delta mismatched.
    InvariantViolation = 15,
    /// Player already has an open round for this token.
    ActiveRoundExists = 16,
    /// A commitment hash has already been recorded for this round.
    RoundAlreadyCommitted = 17,
    /// Cannot resolve a round before the verifier commits the question/answer hash on-chain.
    RoundNotCommitted = 18,
}
