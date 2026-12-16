use soroban_sdk::{contracttype, Address, BytesN, Env};

use crate::errors::Error;
use crate::types::{Round, TokenAccounting, TokenConfig};

/// ~7 days at ~5s/ledger.
pub const INSTANCE_TTL_THRESHOLD: u32 = 17_280 * 7;
/// ~30 days at ~5s/ledger.
pub const INSTANCE_TTL_EXTEND_TO: u32 = 17_280 * 30;
/// ~30 days at ~5s/ledger.
pub const PERSISTENT_TTL_THRESHOLD: u32 = 17_280 * 30;
/// ~120 days at ~5s/ledger.
pub const PERSISTENT_TTL_EXTEND_TO: u32 = 17_280 * 120;

/// Storage keys for [`crate::QuestarContract`].
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub enum DataKey {
    /// Instance: contract admin address.
    Admin,
    /// Instance: authorized off-chain verifier signer address.
    Verifier,
    /// Instance: monotonic 1-based round counter.
    RoundCount,
    /// Instance: per-token staking configuration (`allowed`, `min_stake`, `max_stake`).
    TokenConfig(Address),
    /// Persistent: per-token `{ pool, locked, owed }` accounting.
    TokenAccounting(Address),
    /// Persistent: round state keyed by `round_id`.
    Round(u64),
    /// Persistent: unclaimed resolved payout balance keyed by `(player, token)`.
    PlayerOwed(Address, Address),
    /// Persistent: currently open `round_id` keyed by `(player, token)`.
    ActiveRound(Address, Address),
    /// Persistent: verifier's SHA-256 commitment hash keyed by `round_id`.
    RoundCommitment(u64),
}

/// Extends the contract instance TTL so global config and token policies remain live.
pub fn bump_instance(env: &Env) {
    env.storage()
        .instance()
        .extend_ttl(INSTANCE_TTL_THRESHOLD, INSTANCE_TTL_EXTEND_TO);
}

fn bump_persistent(env: &Env, key: &DataKey) {
    env.storage()
        .persistent()
        .extend_ttl(key, PERSISTENT_TTL_THRESHOLD, PERSISTENT_TTL_EXTEND_TO);
}

pub fn set_admin(env: &Env, admin: &Address) {
    env.storage().instance().set(&DataKey::Admin, admin);
}

pub fn get_admin(env: &Env) -> Result<Address, Error> {
    env.storage()
        .instance()
        .get(&DataKey::Admin)
        .ok_or(Error::NotInitialized)
}

pub fn set_verifier(env: &Env, verifier: &Address) {
    env.storage().instance().set(&DataKey::Verifier, verifier);
}

pub fn get_verifier(env: &Env) -> Result<Address, Error> {
    env.storage()
        .instance()
        .get(&DataKey::Verifier)
        .ok_or(Error::NotInitialized)
}

pub fn set_round_count(env: &Env, count: u64) {
    env.storage().instance().set(&DataKey::RoundCount, &count);
}

pub fn get_round_count(env: &Env) -> u64 {
    env.storage()
        .instance()
        .get(&DataKey::RoundCount)
        .unwrap_or(0)
}

pub fn next_round_id(env: &Env) -> Result<u64, Error> {
    let next = get_round_count(env)
        .checked_add(1)
        .ok_or(Error::ArithmeticOverflow)?;
    set_round_count(env, next);
    Ok(next)
}

pub fn set_token_config(env: &Env, token: &Address, config: &TokenConfig) {
    env.storage()
        .instance()
        .set(&DataKey::TokenConfig(token.clone()), config);
}

pub fn get_token_config(env: &Env, token: &Address) -> Option<TokenConfig> {
    env.storage()
        .instance()
        .get(&DataKey::TokenConfig(token.clone()))
}

pub fn get_token_accounting(env: &Env, token: &Address) -> TokenAccounting {
    let key = DataKey::TokenAccounting(token.clone());
    env.storage()
        .persistent()
        .get(&key)
        .unwrap_or_default()
}

pub fn set_token_accounting(env: &Env, token: &Address, accounting: &TokenAccounting) {
    let key = DataKey::TokenAccounting(token.clone());
    env.storage().persistent().set(&key, accounting);
    bump_persistent(env, &key);
}

pub fn get_round(env: &Env, round_id: u64) -> Option<Round> {
    env.storage().persistent().get(&DataKey::Round(round_id))
}

pub fn set_round(env: &Env, round: &Round) {
    let key = DataKey::Round(round.id);
    env.storage().persistent().set(&key, round);
    bump_persistent(env, &key);
}

pub fn get_player_owed(env: &Env, player: &Address, token: &Address) -> i128 {
    env.storage()
        .persistent()
        .get(&DataKey::PlayerOwed(player.clone(), token.clone()))
        .unwrap_or(0)
}

pub fn set_player_owed(env: &Env, player: &Address, token: &Address, amount: i128) {
    let key = DataKey::PlayerOwed(player.clone(), token.clone());
    if amount == 0 {
        env.storage().persistent().remove(&key);
    } else {
        env.storage().persistent().set(&key, &amount);
        bump_persistent(env, &key);
    }
}

pub fn get_active_round(env: &Env, player: &Address, token: &Address) -> Option<u64> {
    env.storage()
        .persistent()
        .get(&DataKey::ActiveRound(player.clone(), token.clone()))
}

pub fn set_active_round(env: &Env, player: &Address, token: &Address, round_id: u64) {
    let key = DataKey::ActiveRound(player.clone(), token.clone());
    env.storage().persistent().set(&key, &round_id);
    bump_persistent(env, &key);
}

pub fn clear_active_round(env: &Env, player: &Address, token: &Address) {
    let key = DataKey::ActiveRound(player.clone(), token.clone());
    env.storage().persistent().remove(&key);
}

pub fn get_round_commitment(env: &Env, round_id: u64) -> Option<BytesN<32>> {
    env.storage()
        .persistent()
        .get(&DataKey::RoundCommitment(round_id))
}

pub fn set_round_commitment(env: &Env, round_id: u64, hash: &BytesN<32>) {
    let key = DataKey::RoundCommitment(round_id);
    env.storage().persistent().set(&key, hash);
    bump_persistent(env, &key);
}
