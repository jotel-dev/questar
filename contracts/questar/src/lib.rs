//! # Questar — Non-Custodial Skill-Gaming Trivia Contract on Stellar (Soroban)
//!
//! Players stake XLM (via the configured Stellar Asset Contract) into a trivia
//! round backed by an on-chain house liquidity pool. Each open round reserves
//! its full `2.0x` maximum payout in `locked` (`stake` from the player + `1.0x`
//! reserve from `pool`), preventing concurrent rounds from oversubscribing the pool.
//!
//! Before serving trivia questions, the verifier commits a SHA-256 hash of
//! `(round_id, questions, correct answers, secret salt)` via [`QuestarContract::commit_round`].
//! [`QuestarContract::resolve`] rejects any round that does not have an on-chain commitment.
//!
//! ## Payout Tiers
//! - `10 / 10` -> `2.0x`
//! - `8 – 9 / 10` -> `1.5x`
//! - `7 / 10` -> `1.2x`
//! - `0 – 6 / 10` -> `0.0x` (stake stays in `pool`)
//!
//! ## Solvency Invariant
//! For every token managed by the contract, every token-mutating entrypoint
//! enforces the donation-safe invariant:
//!
//! ```text
//! token.balance(contract) >= pool + locked + owed
//! ```

#![no_std]

pub mod errors;
pub mod events;
pub mod storage;
pub mod types;

#[cfg(test)]
mod test;

use soroban_sdk::{contract, contractimpl, token, Address, BytesN, Env};

use crate::errors::Error;
use crate::events::{
    PayoutWithdrawn, PoolFunded, PoolWithdrawn, RoundCommitted, RoundOpened, RoundResolved,
    RoundTimedOut, TokenConfigUpdated, VerifierUpdated,
};
use crate::types::{ContractConfig, Round, RoundStatus, TokenAccounting, TokenConfig};

/// Rounds unresolved for 7,200 seconds (2 hours) become eligible for player timeout refund
/// and can no longer be resolved by the verifier.
pub const TIMEOUT_SECONDS: u64 = 7_200;

/// Number of trivia questions per round (valid scores are `0..=10`).
pub const MAX_SCORE: u32 = 10;

/// The Questar staking trivia Soroban smart contract.
#[contract]
pub struct QuestarContract;

/// Computes the deterministic payout for `(stake, score)` using checked integer math
/// without intermediate `stake * 15` or `stake * 12` overflow.
fn compute_payout(stake: i128, score: u32) -> Result<i128, Error> {
    match score {
        10 => stake.checked_mul(2).ok_or(Error::ArithmeticOverflow),
        8 | 9 => stake
            .checked_add(stake / 2)
            .ok_or(Error::ArithmeticOverflow),
        7 => stake
            .checked_add(stake / 5)
            .ok_or(Error::ArithmeticOverflow),
        0..=6 => Ok(0),
        _ => Err(Error::InvalidScore),
    }
}

/// Enforces the donation-safe solvency invariant `token.balance(contract) >= pool + locked + owed`.
fn enforce_balance_invariant(
    env: &Env,
    token: &Address,
    accounting: &TokenAccounting,
) -> Result<(), Error> {
    if accounting.pool < 0 || accounting.locked < 0 || accounting.owed < 0 {
        return Err(Error::InvariantViolation);
    }
    let expected = accounting
        .pool
        .checked_add(accounting.locked)
        .ok_or(Error::ArithmeticOverflow)?
        .checked_add(accounting.owed)
        .ok_or(Error::ArithmeticOverflow)?;
    let actual = token::Client::new(env, token).balance(&env.current_contract_address());
    if actual < expected {
        return Err(Error::InvariantViolation);
    }
    Ok(())
}

/// Transfers `amount` from `from` into this contract and verifies the exact balance delta
/// so fee-on-transfer tokens cannot break pool accounting.
fn transfer_in_exact(
    env: &Env,
    token: &Address,
    from: &Address,
    amount: i128,
) -> Result<(), Error> {
    let contract_addr = env.current_contract_address();
    let token_client = token::Client::new(env, token);
    let before = token_client.balance(&contract_addr);
    token_client.transfer(from, &contract_addr, &amount);
    let after = token_client.balance(&contract_addr);
    let received = after.checked_sub(before).ok_or(Error::ArithmeticOverflow)?;
    if received != amount {
        return Err(Error::InvariantViolation);
    }
    Ok(())
}

#[contractimpl]
impl QuestarContract {
    /// Atomic constructor invoked once at contract deployment, preventing initialization front-running.
    pub fn __constructor(env: Env, admin: Address, verifier: Address) {
        storage::set_admin(&env, &admin);
        storage::set_verifier(&env, &verifier);
        storage::set_round_count(&env, 0);
        storage::bump_instance(&env);
    }

    /// Configures a token's staking allowlist flag and per-round `[min_stake, max_stake]` limits.
    pub fn set_token_config(
        env: Env,
        token: Address,
        allowed: bool,
        min_stake: i128,
        max_stake: i128,
    ) -> Result<(), Error> {
        let admin = storage::get_admin(&env)?;
        admin.require_auth();
        storage::bump_instance(&env);

        if min_stake <= 0 || max_stake < min_stake || max_stake.checked_mul(2).is_none() {
            return Err(Error::InvalidStakeLimits);
        }

        let cfg = TokenConfig {
            allowed,
            min_stake,
            max_stake,
        };
        storage::set_token_config(&env, &token, &cfg);

        TokenConfigUpdated {
            token,
            allowed,
            min_stake,
            max_stake,
        }
        .publish(&env);

        Ok(())
    }

    /// Enables or disables new stakes for an already-configured token.
    ///
    /// Disabling a token blocks **new stakes only**; `commit_round`, `resolve`, `withdraw`,
    /// `claim_timeout`, and `withdraw_pool` remain fully operational.
    pub fn set_token_allowed(env: Env, token: Address, allowed: bool) -> Result<(), Error> {
        let admin = storage::get_admin(&env)?;
        admin.require_auth();
        storage::bump_instance(&env);

        let mut cfg = storage::get_token_config(&env, &token).ok_or(Error::TokenNotAllowed)?;
        cfg.allowed = allowed;
        storage::set_token_config(&env, &token, &cfg);

        TokenConfigUpdated {
            token,
            allowed: cfg.allowed,
            min_stake: cfg.min_stake,
            max_stake: cfg.max_stake,
        }
        .publish(&env);

        Ok(())
    }

    /// Rotates the authorized backend verifier address (admin only).
    pub fn set_verifier(env: Env, new_verifier: Address) -> Result<(), Error> {
        let admin = storage::get_admin(&env)?;
        admin.require_auth();
        storage::bump_instance(&env);

        let old_verifier = storage::get_verifier(&env)?;
        storage::set_verifier(&env, &new_verifier);

        VerifierUpdated {
            old_verifier,
            new_verifier,
        }
        .publish(&env);

        Ok(())
    }

    /// Deposits `amount` tokens into the house liquidity pool for `token`.
    pub fn fund_pool(
        env: Env,
        funder: Address,
        token: Address,
        amount: i128,
    ) -> Result<i128, Error> {
        funder.require_auth();
        storage::bump_instance(&env);

        if storage::get_token_config(&env, &token).is_none() {
            return Err(Error::TokenNotAllowed);
        }
        if amount <= 0 {
            return Err(Error::InvalidAmount);
        }

        let mut accounting = storage::get_token_accounting(&env, &token);
        accounting.pool = accounting
            .pool
            .checked_add(amount)
            .ok_or(Error::ArithmeticOverflow)?;
        storage::set_token_accounting(&env, &token, &accounting);

        transfer_in_exact(&env, &token, &funder, amount)?;
        enforce_balance_invariant(&env, &token, &accounting)?;

        PoolFunded {
            funder,
            token,
            amount,
            new_pool: accounting.pool,
        }
        .publish(&env);

        Ok(accounting.pool)
    }

    /// Withdraws uncommitted `pool` liquidity to the admin without touching `locked` or `owed`.
    pub fn withdraw_pool(env: Env, token: Address, amount: i128) -> Result<i128, Error> {
        let admin = storage::get_admin(&env)?;
        admin.require_auth();
        storage::bump_instance(&env);

        if amount <= 0 {
            return Err(Error::InvalidAmount);
        }

        let mut accounting = storage::get_token_accounting(&env, &token);
        if accounting.pool < amount {
            return Err(Error::InsufficientPoolLiquidity);
        }

        accounting.pool = accounting
            .pool
            .checked_sub(amount)
            .ok_or(Error::ArithmeticOverflow)?;
        storage::set_token_accounting(&env, &token, &accounting);

        let token_client = token::Client::new(&env, &token);
        token_client.transfer(&env.current_contract_address(), &admin, &amount);

        enforce_balance_invariant(&env, &token, &accounting)?;

        PoolWithdrawn {
            admin,
            token,
            amount,
            new_pool: accounting.pool,
        }
        .publish(&env);

        Ok(accounting.pool)
    }

    /// Stakes `amount` of `token` into a new trivia round and reserves the full `2.0x` max payout.
    ///
    /// Moves `amount` from `pool` plus the player's `amount` deposit into `locked` (`2 * amount`),
    /// ensuring concurrent open rounds can never oversubscribe the house liquidity pool.
    pub fn stake(env: Env, player: Address, token: Address, amount: i128) -> Result<u64, Error> {
        player.require_auth();
        storage::bump_instance(&env);

        let cfg = storage::get_token_config(&env, &token).ok_or(Error::TokenNotAllowed)?;
        if !cfg.allowed {
            return Err(Error::TokenNotAllowed);
        }
        if amount <= 0 {
            return Err(Error::InvalidAmount);
        }
        if amount < cfg.min_stake {
            return Err(Error::StakeBelowMin);
        }
        if amount > cfg.max_stake {
            return Err(Error::StakeAboveMax);
        }
        if storage::get_active_round(&env, &player, &token).is_some() {
            return Err(Error::ActiveRoundExists);
        }

        let max_payout = amount.checked_mul(2).ok_or(Error::ArithmeticOverflow)?;
        let house_reserve = max_payout
            .checked_sub(amount)
            .ok_or(Error::ArithmeticOverflow)?;

        let mut accounting = storage::get_token_accounting(&env, &token);
        if accounting.pool < house_reserve {
            return Err(Error::InsufficientPoolLiquidity);
        }

        accounting.pool = accounting
            .pool
            .checked_sub(house_reserve)
            .ok_or(Error::ArithmeticOverflow)?;
        accounting.locked = accounting
            .locked
            .checked_add(max_payout)
            .ok_or(Error::ArithmeticOverflow)?;

        let round_id = storage::next_round_id(&env)?;
        let created_at = env.ledger().timestamp();
        let round = Round {
            id: round_id,
            player: player.clone(),
            token: token.clone(),
            stake: amount,
            max_payout,
            created_at,
            status: RoundStatus::Open,
            score: 0,
            payout: 0,
            resolved_at: 0,
        };

        storage::set_round(&env, &round);
        storage::set_active_round(&env, &player, &token, round_id);
        storage::set_token_accounting(&env, &token, &accounting);

        transfer_in_exact(&env, &token, &player, amount)?;
        enforce_balance_invariant(&env, &token, &accounting)?;

        RoundOpened {
            round_id,
            player,
            token,
            stake: amount,
            max_payout,
            created_at,
        }
        .publish(&env);

        Ok(round_id)
    }

    /// Records the verifier's SHA-256 commitment hash for an open round before questions are served.
    ///
    /// May be called once per round by the authorized verifier while `round.status == Open`
    /// and strictly before `round.created_at + 7_200`. The hash commits to
    /// `(round_id, questions, correct answers, secret salt)`.
    pub fn commit_round(env: Env, round_id: u64, hash: BytesN<32>) -> Result<(), Error> {
        let verifier = storage::get_verifier(&env)?;
        verifier.require_auth();
        storage::bump_instance(&env);

        let round = storage::get_round(&env, round_id).ok_or(Error::RoundNotFound)?;
        if round.status != RoundStatus::Open {
            return Err(Error::RoundAlreadyClosed);
        }

        let now = env.ledger().timestamp();
        let timeout_at = round
            .created_at
            .checked_add(TIMEOUT_SECONDS)
            .ok_or(Error::ArithmeticOverflow)?;
        if now >= timeout_at {
            return Err(Error::RoundExpired);
        }

        if storage::get_round_commitment(&env, round_id).is_some() {
            return Err(Error::RoundAlreadyCommitted);
        }

        storage::set_round_commitment(&env, round_id, &hash);

        RoundCommitted { round_id, hash }.publish(&env);

        Ok(())
    }

    /// Settles an open, committed round strictly before its 7,200-second timeout (verifier only).
    ///
    /// Rejects rounds without an on-chain commitment from [`Self::commit_round`].
    /// Computes the payout from `score` (`0..=10`), credits `owed` for the player,
    /// and releases `max_payout - payout` back to the house `pool`.
    pub fn resolve(env: Env, round_id: u64, score: u32) -> Result<i128, Error> {
        let verifier = storage::get_verifier(&env)?;
        verifier.require_auth();
        storage::bump_instance(&env);

        let mut round = storage::get_round(&env, round_id).ok_or(Error::RoundNotFound)?;
        if round.status != RoundStatus::Open {
            return Err(Error::RoundAlreadyClosed);
        }

        let now = env.ledger().timestamp();
        let timeout_at = round
            .created_at
            .checked_add(TIMEOUT_SECONDS)
            .ok_or(Error::ArithmeticOverflow)?;
        if now >= timeout_at {
            return Err(Error::RoundExpired);
        }

        if storage::get_round_commitment(&env, round_id).is_none() {
            return Err(Error::RoundNotCommitted);
        }

        if score > MAX_SCORE {
            return Err(Error::InvalidScore);
        }

        let payout = compute_payout(round.stake, score)?;
        let released_to_pool = round
            .max_payout
            .checked_sub(payout)
            .ok_or(Error::ArithmeticOverflow)?;

        let mut accounting = storage::get_token_accounting(&env, &round.token);
        accounting.locked = accounting
            .locked
            .checked_sub(round.max_payout)
            .ok_or(Error::ArithmeticOverflow)?;
        accounting.pool = accounting
            .pool
            .checked_add(released_to_pool)
            .ok_or(Error::ArithmeticOverflow)?;
        accounting.owed = accounting
            .owed
            .checked_add(payout)
            .ok_or(Error::ArithmeticOverflow)?;

        round.status = RoundStatus::Resolved;
        round.score = score;
        round.payout = payout;
        round.resolved_at = now;

        storage::set_round(&env, &round);
        storage::clear_active_round(&env, &round.player, &round.token);
        storage::set_token_accounting(&env, &round.token, &accounting);

        if payout > 0 {
            let current_owed = storage::get_player_owed(&env, &round.player, &round.token);
            let new_owed = current_owed
                .checked_add(payout)
                .ok_or(Error::ArithmeticOverflow)?;
            storage::set_player_owed(&env, &round.player, &round.token, new_owed);
        }

        enforce_balance_invariant(&env, &round.token, &accounting)?;

        RoundResolved {
            round_id,
            player: round.player,
            token: round.token,
            score,
            won: payout > 0,
            payout,
            released_to_pool,
        }
        .publish(&env);

        Ok(payout)
    }

    /// Reclaims 100% of a player's stake if an open round remains unresolved at or after 7,200 seconds.
    ///
    /// Releases the house's `1.0x` reserve back to `pool` and transfers `round.stake`
    /// directly to `round.player`.
    pub fn claim_timeout(env: Env, round_id: u64) -> Result<i128, Error> {
        let mut round = storage::get_round(&env, round_id).ok_or(Error::RoundNotFound)?;
        round.player.require_auth();
        storage::bump_instance(&env);

        if round.status != RoundStatus::Open {
            return Err(Error::RoundAlreadyClosed);
        }

        let now = env.ledger().timestamp();
        let timeout_at = round
            .created_at
            .checked_add(TIMEOUT_SECONDS)
            .ok_or(Error::ArithmeticOverflow)?;
        if now < timeout_at {
            return Err(Error::TimeoutNotReached);
        }

        let refund = round.stake;
        let released_to_pool = round
            .max_payout
            .checked_sub(refund)
            .ok_or(Error::ArithmeticOverflow)?;

        let mut accounting = storage::get_token_accounting(&env, &round.token);
        accounting.locked = accounting
            .locked
            .checked_sub(round.max_payout)
            .ok_or(Error::ArithmeticOverflow)?;
        accounting.pool = accounting
            .pool
            .checked_add(released_to_pool)
            .ok_or(Error::ArithmeticOverflow)?;

        round.status = RoundStatus::TimedOut;
        round.resolved_at = now;

        storage::set_round(&env, &round);
        storage::clear_active_round(&env, &round.player, &round.token);
        storage::set_token_accounting(&env, &round.token, &accounting);

        let token_client = token::Client::new(&env, &round.token);
        token_client.transfer(&env.current_contract_address(), &round.player, &refund);

        enforce_balance_invariant(&env, &round.token, &accounting)?;

        RoundTimedOut {
            round_id,
            player: round.player,
            token: round.token,
            refund,
            released_to_pool,
        }
        .publish(&env);

        Ok(refund)
    }

    /// Transfers all accumulated `owed` payouts for `(player, token)` to `player`.
    pub fn withdraw(env: Env, player: Address, token: Address) -> Result<i128, Error> {
        player.require_auth();
        storage::bump_instance(&env);

        let amount = storage::get_player_owed(&env, &player, &token);
        if amount <= 0 {
            return Err(Error::NothingToWithdraw);
        }

        let mut accounting = storage::get_token_accounting(&env, &token);
        accounting.owed = accounting
            .owed
            .checked_sub(amount)
            .ok_or(Error::ArithmeticOverflow)?;

        storage::set_player_owed(&env, &player, &token, 0);
        storage::set_token_accounting(&env, &token, &accounting);

        let token_client = token::Client::new(&env, &token);
        token_client.transfer(&env.current_contract_address(), &player, &amount);

        enforce_balance_invariant(&env, &token, &accounting)?;

        PayoutWithdrawn {
            player,
            token,
            amount,
        }
        .publish(&env);

        Ok(amount)
    }

    /// Returns global contract configuration (`admin`, `verifier`, `timeout_seconds`).
    pub fn get_config(env: Env) -> Result<ContractConfig, Error> {
        Ok(ContractConfig {
            admin: storage::get_admin(&env)?,
            verifier: storage::get_verifier(&env)?,
            timeout_seconds: TIMEOUT_SECONDS,
        })
    }

    /// Returns the staking policy for `token`, if configured.
    pub fn get_token_config(env: Env, token: Address) -> Option<TokenConfig> {
        storage::get_token_config(&env, &token)
    }

    /// Returns whether new stakes are currently allowed for `token`.
    pub fn is_token_allowed(env: Env, token: Address) -> bool {
        storage::get_token_config(&env, &token)
            .map(|c| c.allowed)
            .unwrap_or(false)
    }

    /// Returns `{ pool, locked, owed }` accounting for `token`.
    pub fn get_accounting(env: Env, token: Address) -> TokenAccounting {
        storage::get_token_accounting(&env, &token)
    }

    /// Returns the stored [`Round`] for `round_id`, if it exists.
    pub fn get_round(env: Env, round_id: u64) -> Option<Round> {
        storage::get_round(&env, round_id)
    }

    /// Returns the verifier's committed SHA-256 hash for `round_id`, if committed.
    pub fn get_commitment(env: Env, round_id: u64) -> Option<BytesN<32>> {
        storage::get_round_commitment(&env, round_id)
    }

    /// Returns the player's currently withdrawable payout balance for `token`.
    pub fn get_owed(env: Env, player: Address, token: Address) -> i128 {
        storage::get_player_owed(&env, &player, &token)
    }

    /// Returns the player's currently open `round_id` for `token`, if any.
    pub fn get_active_round(env: Env, player: Address, token: Address) -> Option<u64> {
        storage::get_active_round(&env, &player, &token)
    }

    /// Returns the total number of rounds opened.
    pub fn round_count(env: Env) -> u64 {
        storage::get_round_count(&env)
    }
}
