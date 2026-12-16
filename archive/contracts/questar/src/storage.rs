//! Storage accessors and TTL management helpers for Questar.

use soroban_sdk::{Address, Env};

use crate::errors::Error;
use crate::types::{AnswerReveal, DataKey, Quest, Submission, TokenAccounting};

/// Ledger threshold (~1 day at ~5s/ledger) below which TTL is extended.
const LIFETIME_THRESHOLD: u32 = 17_280;
/// Ledger bump (~30 days at ~5s/ledger) applied when extending TTL.
const BUMP_AMOUNT: u32 = 518_400;

/// Extends the contract instance storage TTL.
fn bump_instance(env: &Env) {
    env.storage()
        .instance()
        .extend_ttl(LIFETIME_THRESHOLD, BUMP_AMOUNT);
}

/// Extends the TTL of a persistent storage entry.
fn bump_persistent(env: &Env, key: &DataKey) {
    env.storage()
        .persistent()
        .extend_ttl(key, LIFETIME_THRESHOLD, BUMP_AMOUNT);
}

/// Returns the total number of quests created so far.
pub fn get_quest_count(env: &Env) -> u64 {
    env.storage()
        .instance()
        .get(&DataKey::QuestCounter)
        .unwrap_or(0)
}

/// Increments and returns the next `quest_id` (1-indexed).
pub fn next_quest_id(env: &Env) -> Result<u64, Error> {
    let next = get_quest_count(env)
        .checked_add(1)
        .ok_or(Error::ArithmeticOverflow)?;
    env.storage().instance().set(&DataKey::QuestCounter, &next);
    bump_instance(env);
    Ok(next)
}

/// Loads aggregate accounting totals for `token`, defaulting to zeroed totals.
pub fn get_token_accounting(env: &Env, token: &Address) -> TokenAccounting {
    let key = DataKey::TokenAccounting(token.clone());
    env.storage()
        .persistent()
        .get(&key)
        .unwrap_or(TokenAccounting {
            total_remaining_pools: 0,
            total_unclaimed_owed: 0,
        })
}

/// Persists aggregate accounting totals for `token` and extends TTL.
pub fn set_token_accounting(env: &Env, token: &Address, accounting: &TokenAccounting) {
    let key = DataKey::TokenAccounting(token.clone());
    env.storage().persistent().set(&key, accounting);
    bump_persistent(env, &key);
}

/// Loads a quest by `quest_id`.
pub fn get_quest(env: &Env, quest_id: u64) -> Option<Quest> {
    let key = DataKey::Quest(quest_id);
    env.storage().persistent().get(&key)
}

/// Saves a quest by `quest_id` and extends TTL.
pub fn set_quest(env: &Env, quest: &Quest) {
    let key = DataKey::Quest(quest.id);
    env.storage().persistent().set(&key, quest);
    bump_persistent(env, &key);
}

/// Checks whether a submission already exists for `(quest_id, player)`.
pub fn has_submission(env: &Env, quest_id: u64, player: &Address) -> bool {
    let key = DataKey::Submission(quest_id, player.clone());
    env.storage().persistent().has(&key)
}

/// Loads a player's submission for `quest_id`.
pub fn get_submission(env: &Env, quest_id: u64, player: &Address) -> Option<Submission> {
    let key = DataKey::Submission(quest_id, player.clone());
    env.storage().persistent().get(&key)
}

/// Saves a player's submission for `quest_id` and extends TTL.
pub fn set_submission(env: &Env, quest_id: u64, player: &Address, submission: &Submission) {
    let key = DataKey::Submission(quest_id, player.clone());
    env.storage().persistent().set(&key, submission);
    bump_persistent(env, &key);
}

/// Loads the revealed answer key for `quest_id`, if revealed.
pub fn get_reveal(env: &Env, quest_id: u64) -> Option<AnswerReveal> {
    let key = DataKey::Reveal(quest_id);
    env.storage().persistent().get(&key)
}

/// Stores the verified answer key reveal for `quest_id` and extends TTL.
pub fn set_reveal(env: &Env, quest_id: u64, reveal: &AnswerReveal) {
    let key = DataKey::Reveal(quest_id);
    env.storage().persistent().set(&key, reveal);
    bump_persistent(env, &key);
}
