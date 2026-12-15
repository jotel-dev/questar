//! # Questar — Sponsor-Funded Learn-and-Earn Trivia on Stellar
//!
//! Questar lets sponsors fund token prize pools for Stellar-themed trivia quests
//! with a cryptographic SHA-256 commitment to the answer key.
//!
//! ## Lifecycle
//! 1. **Create** ([`QuestarContract::create_quest`]): A sponsor deposits
//!    `reward_per_pass * max_winners` tokens into the contract (verifying the
//!    exact received balance delta to reject fee-on-transfer tokens) and commits
//!    to `sha256(answers || salt)`.
//! 2. **Verify** ([`QuestarContract::submit_result`]): Before `deadline`, the
//!    authorized verifier submits each player's score at most once. Passing scores
//!    reserve a reward from `remaining_pool` into `unclaimed_owed` on a
//!    first-come-first-served basis while `winners_reserved < max_winners`. Extra
//!    passing submissions are recorded without a reservation.
//! 3. **Claim** ([`QuestarContract::claim`]): Players with a passing, reserved
//!    submission claim their fixed `reward_per_pass`. Reserved rewards remain
//!    claimable even after the deadline and after sponsor reclaim.
//! 4. **Reveal** ([`QuestarContract::reveal`]): At or after `deadline`, anyone
//!    holding `(answers, salt)` may reveal the answer key on-chain; the contract
//!    verifies `sha256(answers || salt) == answer_commit` before storing it.
//! 5. **Reclaim** ([`QuestarContract::reclaim`]): At or after `deadline`, the
//!    sponsor recovers uncommitted `remaining_pool` tokens without affecting
//!    rewards already owed to reserved winners.
//!
//! ## Accounting Invariant
//! For every token managed by the contract, every state-mutating entrypoint enforces
//! the donation-safe solvency invariant:
//!
//! ```text
//! token.balance(contract) >= sum(quest.remaining_pool) + sum(quest.unclaimed_owed)
//! ```

#![no_std]

pub mod errors;
pub mod events;
mod storage;
pub mod types;

#[cfg(test)]
mod test;

use soroban_sdk::{contract, contractimpl, token, Address, Bytes, BytesN, Env};

use crate::errors::Error;
use crate::events::{
    AnswersRevealed, FundsReclaimed, QuestCreated, ResultSubmitted, RewardClaimed,
};
use crate::types::{AnswerReveal, Quest, Submission, TokenAccounting};

/// The Questar Soroban smart contract.
#[contract]
pub struct QuestarContract;

/// Verifies the donation-safe solvency invariant for `token`.
///
/// Ensures `token.balance(contract) >= total_remaining_pools + total_unclaimed_owed`
/// so unsolicited direct token transfers cannot DoS the contract while any true
/// accounting shortfall is still rejected.
fn enforce_balance_invariant(
    env: &Env,
    token: &Address,
    accounting: &TokenAccounting,
) -> Result<(), Error> {
    let expected = accounting
        .total_remaining_pools
        .checked_add(accounting.total_unclaimed_owed)
        .ok_or(Error::ArithmeticOverflow)?;
    let actual = token::Client::new(env, token).balance(&env.current_contract_address());
    if actual < expected {
        return Err(Error::InvariantViolation);
    }
    Ok(())
}

#[contractimpl]
impl QuestarContract {
    /// Creates a new trivia quest and transfers `reward_per_pass * max_winners`
    /// tokens from `sponsor` into the contract.
    ///
    /// # Authorization
    /// Requires `sponsor` authorization (including for the token transfer).
    ///
    /// # Errors
    /// - [`Error::InvalidReward`] if `reward_per_pass <= 0`.
    /// - [`Error::InvalidMaxWinners`] if `max_winners == 0`.
    /// - [`Error::InvalidPassThreshold`] if `pass_threshold == 0`.
    /// - [`Error::InvalidDeadline`] if `deadline <= current ledger timestamp`.
    /// - [`Error::ArithmeticOverflow`] if `reward_per_pass * max_winners` overflows.
    /// - [`Error::InvariantViolation`] if the post-transfer balance does not match accounting.
    #[allow(clippy::too_many_arguments)]
    pub fn create_quest(
        env: Env,
        sponsor: Address,
        token: Address,
        reward_per_pass: i128,
        max_winners: u32,
        pass_threshold: u32,
        answer_commit: BytesN<32>,
        deadline: u64,
        verifier: Address,
    ) -> Result<u64, Error> {
        sponsor.require_auth();

        if reward_per_pass <= 0 {
            return Err(Error::InvalidReward);
        }
        if max_winners == 0 {
            return Err(Error::InvalidMaxWinners);
        }
        if pass_threshold == 0 {
            return Err(Error::InvalidPassThreshold);
        }
        if deadline <= env.ledger().timestamp() {
            return Err(Error::InvalidDeadline);
        }

        let total_pool = reward_per_pass
            .checked_mul(i128::from(max_winners))
            .ok_or(Error::ArithmeticOverflow)?;

        let quest_id = storage::next_quest_id(&env)?;

        let quest = Quest {
            id: quest_id,
            sponsor: sponsor.clone(),
            token: token.clone(),
            reward_per_pass,
            max_winners,
            pass_threshold,
            answer_commit: answer_commit.clone(),
            deadline,
            verifier: verifier.clone(),
            winners_claimed: 0,
            winners_reserved: 0,
            remaining_pool: total_pool,
            unclaimed_owed: 0,
            revealed: false,
            reclaimed: false,
        };

        let mut accounting = storage::get_token_accounting(&env, &token);
        accounting.total_remaining_pools = accounting
            .total_remaining_pools
            .checked_add(total_pool)
            .ok_or(Error::ArithmeticOverflow)?;

        storage::set_quest(&env, &quest);
        storage::set_token_accounting(&env, &token, &accounting);

        let contract_addr = env.current_contract_address();
        let token_client = token::Client::new(&env, &token);
        let balance_before = token_client.balance(&contract_addr);
        token_client.transfer(&sponsor, &contract_addr, &total_pool);
        let balance_after = token_client.balance(&contract_addr);

        let received = balance_after
            .checked_sub(balance_before)
            .ok_or(Error::ArithmeticOverflow)?;
        if received != total_pool {
            return Err(Error::InvariantViolation);
        }

        enforce_balance_invariant(&env, &token, &accounting)?;

        QuestCreated {
            quest_id,
            sponsor,
            token,
            reward_per_pass,
            max_winners,
            pass_threshold,
            answer_commit,
            deadline,
            verifier,
            total_pool,
        }
        .publish(&env);

        Ok(quest_id)
    }

    /// Records a player's verified trivia score for `quest_id`.
    ///
    /// May be called at most once per `(quest_id, player)` strictly before
    /// `quest.deadline`. When `score >= quest.pass_threshold` and
    /// `quest.winners_reserved < quest.max_winners`, one `reward_per_pass` is
    /// reserved from `remaining_pool` into `unclaimed_owed` for this player.
    /// Extra passing submissions after `max_winners` slots are reserved are
    /// recorded on-chain with `reserved = false` and cannot claim.
    ///
    /// # Authorization
    /// Requires `quest.verifier` authorization.
    ///
    /// # Errors
    /// - [`Error::QuestNotFound`] if `quest_id` does not exist.
    /// - [`Error::DeadlinePassed`] if `current timestamp >= quest.deadline`.
    /// - [`Error::AlreadySubmitted`] if `player` already has a recorded score.
    pub fn submit_result(
        env: Env,
        quest_id: u64,
        player: Address,
        score: u32,
    ) -> Result<(), Error> {
        let mut quest = storage::get_quest(&env, quest_id).ok_or(Error::QuestNotFound)?;
        quest.verifier.require_auth();

        if env.ledger().timestamp() >= quest.deadline {
            return Err(Error::DeadlinePassed);
        }
        if storage::has_submission(&env, quest_id, &player) {
            return Err(Error::AlreadySubmitted);
        }

        let passed = score >= quest.pass_threshold;
        let reserved = passed && quest.winners_reserved < quest.max_winners;
        let submission = Submission {
            score,
            reserved,
            claimed: false,
        };
        storage::set_submission(&env, quest_id, &player, &submission);

        let mut accounting = storage::get_token_accounting(&env, &quest.token);

        if reserved {
            quest.winners_reserved = quest
                .winners_reserved
                .checked_add(1)
                .ok_or(Error::ArithmeticOverflow)?;
            quest.remaining_pool = quest
                .remaining_pool
                .checked_sub(quest.reward_per_pass)
                .ok_or(Error::ArithmeticOverflow)?;
            quest.unclaimed_owed = quest
                .unclaimed_owed
                .checked_add(quest.reward_per_pass)
                .ok_or(Error::ArithmeticOverflow)?;

            accounting.total_remaining_pools = accounting
                .total_remaining_pools
                .checked_sub(quest.reward_per_pass)
                .ok_or(Error::ArithmeticOverflow)?;
            accounting.total_unclaimed_owed = accounting
                .total_unclaimed_owed
                .checked_add(quest.reward_per_pass)
                .ok_or(Error::ArithmeticOverflow)?;

            storage::set_quest(&env, &quest);
            storage::set_token_accounting(&env, &quest.token, &accounting);
        }

        enforce_balance_invariant(&env, &quest.token, &accounting)?;

        ResultSubmitted {
            quest_id,
            player,
            score,
            passed,
            reserved,
        }
        .publish(&env);

        Ok(())
    }

    /// Pays the fixed quest reward to a passing, reserved `player`.
    ///
    /// Requires `submission.score >= quest.pass_threshold`, `submission.reserved`,
    /// and `quest.winners_claimed < quest.max_winners`. Reserved winners may claim
    /// either before or after the deadline (even after the sponsor reclaims
    /// uncommitted funds).
    ///
    /// # Authorization
    /// Requires `player` authorization.
    ///
    /// # Errors
    /// - [`Error::QuestNotFound`] if `quest_id` does not exist.
    /// - [`Error::SubmissionNotFound`] if no score was submitted for `player`.
    /// - [`Error::AlreadyClaimed`] if `player` has already claimed.
    /// - [`Error::ScoreBelowThreshold`] if `submission.score < quest.pass_threshold`.
    /// - [`Error::MaxWinnersReached`] if the player was not reserved or `winners_claimed >= max_winners`.
    pub fn claim(env: Env, quest_id: u64, player: Address) -> Result<i128, Error> {
        player.require_auth();

        let mut quest = storage::get_quest(&env, quest_id).ok_or(Error::QuestNotFound)?;
        let mut submission =
            storage::get_submission(&env, quest_id, &player).ok_or(Error::SubmissionNotFound)?;

        if submission.claimed {
            return Err(Error::AlreadyClaimed);
        }
        if submission.score < quest.pass_threshold {
            return Err(Error::ScoreBelowThreshold);
        }
        if !submission.reserved || quest.winners_claimed >= quest.max_winners {
            return Err(Error::MaxWinnersReached);
        }
        if quest.unclaimed_owed < quest.reward_per_pass {
            return Err(Error::InvariantViolation);
        }

        let payout = quest.reward_per_pass;

        submission.claimed = true;
        quest.winners_claimed = quest
            .winners_claimed
            .checked_add(1)
            .ok_or(Error::ArithmeticOverflow)?;
        quest.unclaimed_owed = quest
            .unclaimed_owed
            .checked_sub(payout)
            .ok_or(Error::ArithmeticOverflow)?;

        let mut accounting = storage::get_token_accounting(&env, &quest.token);
        accounting.total_unclaimed_owed = accounting
            .total_unclaimed_owed
            .checked_sub(payout)
            .ok_or(Error::ArithmeticOverflow)?;

        storage::set_submission(&env, quest_id, &player, &submission);
        storage::set_quest(&env, &quest);
        storage::set_token_accounting(&env, &quest.token, &accounting);

        let token_client = token::Client::new(&env, &quest.token);
        token_client.transfer(&env.current_contract_address(), &player, &payout);

        enforce_balance_invariant(&env, &quest.token, &accounting)?;

        RewardClaimed {
            quest_id,
            player,
            amount: payout,
        }
        .publish(&env);

        Ok(payout)
    }

    /// Reveals and verifies the committed answer key at or after `quest.deadline`.
    ///
    /// Computes `sha256(answers || salt)` and checks it against `quest.answer_commit`.
    /// Because the preimage itself is cryptographically authenticated by SHA-256,
    /// any caller holding `(answers, salt)` may publish the reveal once the
    /// deadline has been reached.
    ///
    /// # Errors
    /// - [`Error::QuestNotFound`] if `quest_id` does not exist.
    /// - [`Error::DeadlineNotReached`] if `current timestamp < quest.deadline`.
    /// - [`Error::AlreadyRevealed`] if the answer key was already revealed.
    /// - [`Error::InvalidReveal`] if `sha256(answers || salt) != quest.answer_commit`.
    pub fn reveal(env: Env, quest_id: u64, answers: Bytes, salt: Bytes) -> Result<(), Error> {
        let mut quest = storage::get_quest(&env, quest_id).ok_or(Error::QuestNotFound)?;

        if env.ledger().timestamp() < quest.deadline {
            return Err(Error::DeadlineNotReached);
        }
        if quest.revealed {
            return Err(Error::AlreadyRevealed);
        }

        let mut preimage = Bytes::new(&env);
        preimage.append(&answers);
        preimage.append(&salt);
        let computed: BytesN<32> = env.crypto().sha256(&preimage).into();

        if computed != quest.answer_commit {
            return Err(Error::InvalidReveal);
        }

        quest.revealed = true;
        storage::set_quest(&env, &quest);
        storage::set_reveal(&env, quest_id, &AnswerReveal { answers, salt });

        AnswersRevealed {
            quest_id,
            answer_commit: quest.answer_commit,
        }
        .publish(&env);

        Ok(())
    }

    /// Returns uncommitted `remaining_pool` tokens to `quest.sponsor` at or
    /// after `quest.deadline`.
    ///
    /// Funds reserved in `unclaimed_owed` for passing players who have not yet
    /// claimed remain safely held in the contract.
    ///
    /// # Authorization
    /// Requires `quest.sponsor` authorization.
    ///
    /// # Errors
    /// - [`Error::QuestNotFound`] if `quest_id` does not exist.
    /// - [`Error::DeadlineNotReached`] if `current timestamp < quest.deadline`.
    /// - [`Error::AlreadyReclaimed`] if the sponsor already reclaimed this quest.
    /// - [`Error::NothingToReclaim`] if `quest.remaining_pool == 0`.
    pub fn reclaim(env: Env, quest_id: u64) -> Result<i128, Error> {
        let mut quest = storage::get_quest(&env, quest_id).ok_or(Error::QuestNotFound)?;
        quest.sponsor.require_auth();

        if env.ledger().timestamp() < quest.deadline {
            return Err(Error::DeadlineNotReached);
        }
        if quest.reclaimed {
            return Err(Error::AlreadyReclaimed);
        }
        if quest.remaining_pool <= 0 {
            return Err(Error::NothingToReclaim);
        }

        let amount = quest.remaining_pool;
        quest.remaining_pool = 0;
        quest.reclaimed = true;

        let mut accounting = storage::get_token_accounting(&env, &quest.token);
        accounting.total_remaining_pools = accounting
            .total_remaining_pools
            .checked_sub(amount)
            .ok_or(Error::ArithmeticOverflow)?;

        storage::set_quest(&env, &quest);
        storage::set_token_accounting(&env, &quest.token, &accounting);

        let token_client = token::Client::new(&env, &quest.token);
        token_client.transfer(&env.current_contract_address(), &quest.sponsor, &amount);

        enforce_balance_invariant(&env, &quest.token, &accounting)?;

        FundsReclaimed {
            quest_id,
            sponsor: quest.sponsor,
            amount,
        }
        .publish(&env);

        Ok(amount)
    }

    /// Returns the total number of quests created.
    pub fn quest_count(env: Env) -> u64 {
        storage::get_quest_count(&env)
    }

    /// Returns the stored [`Quest`] metadata and accounting state for `quest_id`.
    pub fn get_quest(env: Env, quest_id: u64) -> Option<Quest> {
        storage::get_quest(&env, quest_id)
    }

    /// Returns a player's [`Submission`] for `quest_id`, if one has been posted.
    pub fn get_submission(env: Env, quest_id: u64, player: Address) -> Option<Submission> {
        storage::get_submission(&env, quest_id, &player)
    }

    /// Returns the revealed [`AnswerReveal`] for `quest_id`, if revealed.
    pub fn get_reveal(env: Env, quest_id: u64) -> Option<AnswerReveal> {
        storage::get_reveal(&env, quest_id)
    }

    /// Returns aggregate remaining pool and unclaimed owed totals for `token`.
    pub fn get_token_accounting(env: Env, token: Address) -> TokenAccounting {
        storage::get_token_accounting(&env, &token)
    }
}
