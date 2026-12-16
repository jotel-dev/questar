#![cfg(test)]

extern crate std;

use std::vec::Vec;

use soroban_sdk::testutils::{Address as _, Events as _, Ledger as _, MockAuth, MockAuthInvoke};
use soroban_sdk::{
    contract, contractimpl, token, Address, Bytes, BytesN, Env, Event as _, IntoVal,
};

use crate::errors::Error;
use crate::events::{
    AnswersRevealed, FundsReclaimed, QuestCreated, ResultSubmitted, RewardClaimed,
};
use crate::types::AnswerReveal;
use crate::{QuestarContract, QuestarContractClient};

/// Computes `sha256(answers || salt)` using the Soroban host crypto primitive.
fn compute_commit(env: &Env, answers: &Bytes, salt: &Bytes) -> BytesN<32> {
    let mut preimage = Bytes::new(env);
    preimage.append(answers);
    preimage.append(salt);
    env.crypto().sha256(&preimage).into()
}

/// Helper bundle for single-token unit tests.
struct TestFixture<'a> {
    env: Env,
    contract_id: Address,
    client: QuestarContractClient<'a>,
    token_id: Address,
    token_client: token::Client<'a>,
    token_admin: token::StellarAssetClient<'a>,
    sponsor: Address,
    verifier: Address,
}

impl<'a> TestFixture<'a> {
    fn new() -> Self {
        let env = Env::default();
        env.mock_all_auths();
        env.ledger().with_mut(|li| {
            li.timestamp = 1_000;
            li.sequence_number = 100;
        });

        let contract_id = env.register(QuestarContract, ());
        let client = QuestarContractClient::new(&env, &contract_id);

        let token_issuer = Address::generate(&env);
        let sac = env.register_stellar_asset_contract_v2(token_issuer);
        let token_id = sac.address();
        let token_client = token::Client::new(&env, &token_id);
        let token_admin = token::StellarAssetClient::new(&env, &token_id);

        let sponsor = Address::generate(&env);
        let verifier = Address::generate(&env);
        token_admin.mint(&sponsor, &100_000);

        Self {
            env,
            contract_id,
            client,
            token_id,
            token_client,
            token_admin,
            sponsor,
            verifier,
        }
    }

    fn assert_invariant(&self) {
        let accounting = self.client.get_token_accounting(&self.token_id);
        let balance = self.token_client.balance(&self.contract_id);
        assert_eq!(
            balance,
            accounting.total_remaining_pools + accounting.total_unclaimed_owed,
            "contract balance must equal remaining_pools + unclaimed_owed"
        );
    }

    fn create_default_quest(&self, reward_per_pass: i128, max_winners: u32) -> (u64, Bytes, Bytes) {
        let answers = Bytes::from_slice(&self.env, b"A,C,B,D,A");
        let salt = Bytes::from_slice(&self.env, b"stellar-full-orbit-salt");
        let commit = compute_commit(&self.env, &answers, &salt);
        let deadline = self.env.ledger().timestamp() + 3_600;
        let quest_id = self.client.create_quest(
            &self.sponsor,
            &self.token_id,
            &reward_per_pass,
            &max_winners,
            &70,
            &commit,
            &deadline,
            &self.verifier,
        );
        (quest_id, answers, salt)
    }
}

#[test]
fn test_create_quest_funds_contract_and_emits_event() {
    let f = TestFixture::new();
    let answers = Bytes::from_slice(&f.env, b"B,A,D");
    let salt = Bytes::from_slice(&f.env, b"salt-1");
    let commit = compute_commit(&f.env, &answers, &salt);
    let deadline = 5_000;

    let quest_id = f.client.create_quest(
        &f.sponsor,
        &f.token_id,
        &250,
        &4,
        &80,
        &commit,
        &deadline,
        &f.verifier,
    );
    let created_events = f.env.events().all();

    let expected_event = QuestCreated {
        quest_id,
        sponsor: f.sponsor.clone(),
        token: f.token_id.clone(),
        reward_per_pass: 250,
        max_winners: 4,
        pass_threshold: 80,
        answer_commit: commit.clone(),
        deadline,
        verifier: f.verifier.clone(),
        total_pool: 1_000,
    }
    .to_xdr(&f.env, &f.contract_id);
    assert!(created_events.events().contains(&expected_event));

    assert_eq!(quest_id, 1);
    assert_eq!(f.client.quest_count(), 1);
    assert_eq!(f.token_client.balance(&f.contract_id), 1_000);
    assert_eq!(f.token_client.balance(&f.sponsor), 99_000);

    let quest = f.client.get_quest(&quest_id).unwrap();
    assert_eq!(quest.sponsor, f.sponsor);
    assert_eq!(quest.token, f.token_id);
    assert_eq!(quest.reward_per_pass, 250);
    assert_eq!(quest.max_winners, 4);
    assert_eq!(quest.pass_threshold, 80);
    assert_eq!(quest.answer_commit, commit);
    assert_eq!(quest.deadline, deadline);
    assert_eq!(quest.verifier, f.verifier);
    assert_eq!(quest.winners_claimed, 0);
    assert_eq!(quest.winners_reserved, 0);
    assert_eq!(quest.remaining_pool, 1_000);
    assert_eq!(quest.unclaimed_owed, 0);
    assert!(!quest.revealed);
    assert!(!quest.reclaimed);

    f.assert_invariant();
}

#[test]
fn test_create_quest_rejects_invalid_params() {
    let f = TestFixture::new();
    let commit = compute_commit(
        &f.env,
        &Bytes::from_slice(&f.env, b"A"),
        &Bytes::from_slice(&f.env, b"S"),
    );
    let now = f.env.ledger().timestamp();

    assert_eq!(
        f.client.try_create_quest(
            &f.sponsor,
            &f.token_id,
            &0,
            &2,
            &50,
            &commit,
            &(now + 100),
            &f.verifier
        ),
        Err(Ok(Error::InvalidReward))
    );
    assert_eq!(
        f.client.try_create_quest(
            &f.sponsor,
            &f.token_id,
            &-10,
            &2,
            &50,
            &commit,
            &(now + 100),
            &f.verifier
        ),
        Err(Ok(Error::InvalidReward))
    );
    assert_eq!(
        f.client.try_create_quest(
            &f.sponsor,
            &f.token_id,
            &100,
            &0,
            &50,
            &commit,
            &(now + 100),
            &f.verifier
        ),
        Err(Ok(Error::InvalidMaxWinners))
    );
    assert_eq!(
        f.client.try_create_quest(
            &f.sponsor,
            &f.token_id,
            &100,
            &2,
            &0,
            &commit,
            &(now + 100),
            &f.verifier
        ),
        Err(Ok(Error::InvalidPassThreshold))
    );
    assert_eq!(
        f.client.try_create_quest(
            &f.sponsor,
            &f.token_id,
            &100,
            &2,
            &50,
            &commit,
            &now,
            &f.verifier
        ),
        Err(Ok(Error::InvalidDeadline))
    );
    assert_eq!(
        f.client.try_create_quest(
            &f.sponsor,
            &f.token_id,
            &i128::MAX,
            &2,
            &50,
            &commit,
            &(now + 100),
            &f.verifier
        ),
        Err(Ok(Error::ArithmeticOverflow))
    );

    assert_eq!(f.client.quest_count(), 0);
    f.assert_invariant();
}

#[test]
fn test_submit_result_records_scores_and_reserves_owed_rewards() {
    let f = TestFixture::new();
    let (quest_id, _, _) = f.create_default_quest(500, 2);

    let p1 = Address::generate(&f.env);
    let p2 = Address::generate(&f.env);

    // Passing score moves 500 from remaining_pool to unclaimed_owed.
    f.client.submit_result(&quest_id, &p1, &85);
    let submit_events = f.env.events().all();
    let pass_event = ResultSubmitted {
        quest_id,
        player: p1.clone(),
        score: 85,
        passed: true,
        reserved: true,
    }
    .to_xdr(&f.env, &f.contract_id);
    assert!(submit_events.events().contains(&pass_event));

    let q = f.client.get_quest(&quest_id).unwrap();
    assert_eq!(q.remaining_pool, 500);
    assert_eq!(q.unclaimed_owed, 500);
    assert_eq!(q.winners_reserved, 1);

    let sub1 = f.client.get_submission(&quest_id, &p1).unwrap();
    assert_eq!(sub1.score, 85);
    assert!(sub1.reserved);
    assert!(!sub1.claimed);

    // Failing score leaves pool split untouched and is not reserved.
    f.client.submit_result(&quest_id, &p2, &69);
    let q = f.client.get_quest(&quest_id).unwrap();
    assert_eq!(q.remaining_pool, 500);
    assert_eq!(q.unclaimed_owed, 500);
    assert_eq!(q.winners_reserved, 1);
    let sub2 = f.client.get_submission(&quest_id, &p2).unwrap();
    assert_eq!(sub2.score, 69);
    assert!(!sub2.reserved);
    assert!(!sub2.claimed);

    // Duplicate submission is rejected.
    assert_eq!(
        f.client.try_submit_result(&quest_id, &p1, &100),
        Err(Ok(Error::AlreadySubmitted))
    );

    // Non-existent quest is rejected.
    assert_eq!(
        f.client.try_submit_result(&999, &p1, &90),
        Err(Ok(Error::QuestNotFound))
    );

    f.assert_invariant();
}

#[test]
fn test_submit_result_late_submission_rejected() {
    let f = TestFixture::new();
    let (quest_id, _, _) = f.create_default_quest(500, 2);
    let deadline = f.client.get_quest(&quest_id).unwrap().deadline;

    let p1 = Address::generate(&f.env);
    let p2 = Address::generate(&f.env);

    // At exact deadline timestamp, submissions are closed.
    f.env.ledger().with_mut(|li| li.timestamp = deadline);
    assert_eq!(
        f.client.try_submit_result(&quest_id, &p1, &90),
        Err(Ok(Error::DeadlinePassed))
    );

    // After deadline, submissions remain closed.
    f.env.ledger().with_mut(|li| li.timestamp = deadline + 500);
    assert_eq!(
        f.client.try_submit_result(&quest_id, &p2, &100),
        Err(Ok(Error::DeadlinePassed))
    );

    assert!(f.client.get_submission(&quest_id, &p1).is_none());
    f.assert_invariant();
}

#[test]
fn test_claim_pays_passing_player_and_enforces_max_winners() {
    let f = TestFixture::new();
    let (quest_id, _, _) = f.create_default_quest(300, 2);

    let p1 = Address::generate(&f.env);
    let p2 = Address::generate(&f.env);
    let p3 = Address::generate(&f.env);
    let p_fail = Address::generate(&f.env);
    let p_unsubmitted = Address::generate(&f.env);

    // 3 players pass for 2 winner slots, plus 1 failing player.
    // FCFS reservation grants winner slots to p1 and p2; p3 is recorded without reservation.
    f.client.submit_result(&quest_id, &p1, &70); // exact threshold passes
    f.client.submit_result(&quest_id, &p2, &95);
    f.client.submit_result(&quest_id, &p3, &100);
    f.client.submit_result(&quest_id, &p_fail, &69);

    let q = f.client.get_quest(&quest_id).unwrap();
    assert_eq!(q.remaining_pool, 0);
    assert_eq!(q.unclaimed_owed, 600);
    assert_eq!(q.winners_reserved, 2);
    f.assert_invariant();

    // Failing, unsubmitted, and unreserved players cannot claim.
    assert_eq!(
        f.client.try_claim(&quest_id, &p_fail),
        Err(Ok(Error::ScoreBelowThreshold))
    );
    assert_eq!(
        f.client.try_claim(&quest_id, &p_unsubmitted),
        Err(Ok(Error::SubmissionNotFound))
    );
    assert_eq!(
        f.client.try_claim(&quest_id, &p3),
        Err(Ok(Error::MaxWinnersReached))
    );

    // Reserved winners can claim in any order: p2 then p1 succeed.
    assert_eq!(f.client.claim(&quest_id, &p2), 300);
    let claim_events = f.env.events().all();
    let claimed_event = RewardClaimed {
        quest_id,
        player: p2.clone(),
        amount: 300,
    }
    .to_xdr(&f.env, &f.contract_id);
    assert!(claim_events.events().contains(&claimed_event));
    assert_eq!(f.token_client.balance(&p2), 300);
    f.assert_invariant();

    assert_eq!(f.client.claim(&quest_id, &p1), 300);
    assert_eq!(f.token_client.balance(&p1), 300);
    f.assert_invariant();

    // Unreserved passing player still fails with MaxWinnersReached.
    assert_eq!(
        f.client.try_claim(&quest_id, &p3),
        Err(Ok(Error::MaxWinnersReached))
    );
    assert_eq!(f.token_client.balance(&p3), 0);
    assert_eq!(f.token_client.balance(&f.contract_id), 0);
    f.assert_invariant();
}

#[test]
fn test_oversubscription_fcfs_reservation() {
    let f = TestFixture::new();
    let (quest_id, _, _) = f.create_default_quest(300, 2);
    let deadline = f.client.get_quest(&quest_id).unwrap().deadline;

    let p1 = Address::generate(&f.env);
    let p2 = Address::generate(&f.env);
    let p3 = Address::generate(&f.env);
    let p4 = Address::generate(&f.env);

    // First two passers reserve the two winner slots.
    f.client.submit_result(&quest_id, &p1, &75);
    f.client.submit_result(&quest_id, &p2, &80);

    // Third and fourth passers are recorded on-chain, but NOT reserved.
    f.client.submit_result(&quest_id, &p3, &100);
    let p3_events = f.env.events().all();
    let expected_p3_event = ResultSubmitted {
        quest_id,
        player: p3.clone(),
        score: 100,
        passed: true,
        reserved: false,
    }
    .to_xdr(&f.env, &f.contract_id);
    assert!(p3_events.events().contains(&expected_p3_event));

    f.client.submit_result(&quest_id, &p4, &90);

    let sub1 = f.client.get_submission(&quest_id, &p1).unwrap();
    let sub2 = f.client.get_submission(&quest_id, &p2).unwrap();
    let sub3 = f.client.get_submission(&quest_id, &p3).unwrap();
    let sub4 = f.client.get_submission(&quest_id, &p4).unwrap();
    assert!(sub1.reserved && sub2.reserved);
    assert_eq!(sub3.score, 100);
    assert!(!sub3.reserved && !sub3.claimed);
    assert_eq!(sub4.score, 90);
    assert!(!sub4.reserved && !sub4.claimed);

    let q = f.client.get_quest(&quest_id).unwrap();
    assert_eq!(q.winners_reserved, 2);
    assert_eq!(q.winners_claimed, 0);
    assert_eq!(q.remaining_pool, 0);
    assert_eq!(q.unclaimed_owed, 600);
    f.assert_invariant();

    // Extra passing players cannot claim even before reserved winners claim.
    assert_eq!(
        f.client.try_claim(&quest_id, &p3),
        Err(Ok(Error::MaxWinnersReached))
    );
    assert_eq!(
        f.client.try_claim(&quest_id, &p4),
        Err(Ok(Error::MaxWinnersReached))
    );

    // Reserved winners claim their guaranteed rewards.
    assert_eq!(f.client.claim(&quest_id, &p1), 300);
    assert_eq!(f.client.claim(&quest_id, &p2), 300);
    assert_eq!(f.token_client.balance(&p1), 300);
    assert_eq!(f.token_client.balance(&p2), 300);
    assert_eq!(f.token_client.balance(&p3), 0);
    assert_eq!(f.token_client.balance(&p4), 0);
    assert_eq!(f.token_client.balance(&f.contract_id), 0);

    // After deadline, reclaim sees no uncommitted pool left.
    f.env.ledger().with_mut(|li| li.timestamp = deadline + 1);
    assert_eq!(
        f.client.try_reclaim(&quest_id),
        Err(Ok(Error::NothingToReclaim))
    );
    f.assert_invariant();
}

#[test]
fn test_double_claim_rejected() {
    let f = TestFixture::new();
    let (quest_id, _, _) = f.create_default_quest(400, 3);
    let player = Address::generate(&f.env);

    f.client.submit_result(&quest_id, &player, &90);
    assert_eq!(f.client.claim(&quest_id, &player), 400);
    assert_eq!(
        f.client.try_claim(&quest_id, &player),
        Err(Ok(Error::AlreadyClaimed))
    );

    assert_eq!(f.token_client.balance(&player), 400);
    assert_eq!(f.token_client.balance(&f.contract_id), 800);
    f.assert_invariant();
}

#[test]
fn test_reveal_verifies_commitment_after_deadline() {
    let f = TestFixture::new();
    let (quest_id, answers, salt) = f.create_default_quest(100, 2);
    let quest = f.client.get_quest(&quest_id).unwrap();

    // Reveal before deadline is rejected.
    assert_eq!(
        f.client.try_reveal(&quest_id, &answers, &salt),
        Err(Ok(Error::DeadlineNotReached))
    );
    assert!(f.client.get_reveal(&quest_id).is_none());

    // Advance to deadline and reveal.
    f.env.ledger().with_mut(|li| li.timestamp = quest.deadline);
    f.client.reveal(&quest_id, &answers, &salt);
    let reveal_events = f.env.events().all();

    let expected_event = AnswersRevealed {
        quest_id,
        answer_commit: quest.answer_commit,
    }
    .to_xdr(&f.env, &f.contract_id);
    assert!(reveal_events.events().contains(&expected_event));

    let stored = f.client.get_reveal(&quest_id).unwrap();
    assert_eq!(
        stored,
        AnswerReveal {
            answers: answers.clone(),
            salt: salt.clone(),
        }
    );
    assert!(f.client.get_quest(&quest_id).unwrap().revealed);

    // Re-revealing is rejected.
    assert_eq!(
        f.client.try_reveal(&quest_id, &answers, &salt),
        Err(Ok(Error::AlreadyRevealed))
    );
}

#[test]
fn test_bad_reveal_rejected() {
    let f = TestFixture::new();
    let (quest_id, answers, salt) = f.create_default_quest(100, 2);
    let deadline = f.client.get_quest(&quest_id).unwrap().deadline;
    f.env.ledger().with_mut(|li| li.timestamp = deadline + 1);

    let wrong_answers = Bytes::from_slice(&f.env, b"A,C,B,D,B");
    let wrong_salt = Bytes::from_slice(&f.env, b"wrong-salt");

    assert_eq!(
        f.client.try_reveal(&quest_id, &wrong_answers, &salt),
        Err(Ok(Error::InvalidReveal))
    );
    assert_eq!(
        f.client.try_reveal(&quest_id, &answers, &wrong_salt),
        Err(Ok(Error::InvalidReveal))
    );
    // Order matters: sha256(salt || answers) != sha256(answers || salt).
    assert_eq!(
        f.client.try_reveal(&quest_id, &salt, &answers),
        Err(Ok(Error::InvalidReveal))
    );
    assert_eq!(
        f.client.try_reveal(&999, &answers, &salt),
        Err(Ok(Error::QuestNotFound))
    );

    assert!(!f.client.get_quest(&quest_id).unwrap().revealed);
    assert!(f.client.get_reveal(&quest_id).is_none());
}

#[test]
fn test_reclaim_returns_uncommitted_funds_and_protects_owed_rewards() {
    let f = TestFixture::new();
    // Pool = 200 * 4 = 800
    let (quest_id, _, _) = f.create_default_quest(200, 4);
    let deadline = f.client.get_quest(&quest_id).unwrap().deadline;

    let p1 = Address::generate(&f.env);
    let p2 = Address::generate(&f.env);

    // Two players pass before deadline; p1 claims immediately, p2 waits until after reclaim.
    f.client.submit_result(&quest_id, &p1, &80);
    f.client.submit_result(&quest_id, &p2, &90);
    f.client.claim(&quest_id, &p1);
    f.assert_invariant();

    // Early reclaim fails.
    assert_eq!(
        f.client.try_reclaim(&quest_id),
        Err(Ok(Error::DeadlineNotReached))
    );

    // Advance past deadline: 2 slots uncommitted (400), 1 slot still owed to p2 (200).
    f.env.ledger().with_mut(|li| li.timestamp = deadline);
    let sponsor_before = f.token_client.balance(&f.sponsor);
    let reclaimed = f.client.reclaim(&quest_id);
    let reclaim_events = f.env.events().all();
    assert_eq!(reclaimed, 400);

    let reclaim_event = FundsReclaimed {
        quest_id,
        sponsor: f.sponsor.clone(),
        amount: 400,
    }
    .to_xdr(&f.env, &f.contract_id);
    assert!(reclaim_events.events().contains(&reclaim_event));

    assert_eq!(f.token_client.balance(&f.sponsor), sponsor_before + 400);
    assert_eq!(f.token_client.balance(&f.contract_id), 200);
    f.assert_invariant();

    // Second reclaim fails.
    assert_eq!(
        f.client.try_reclaim(&quest_id),
        Err(Ok(Error::AlreadyReclaimed))
    );

    // p2 can still claim their owed reward after sponsor reclaim!
    assert_eq!(f.client.claim(&quest_id, &p2), 200);
    assert_eq!(f.token_client.balance(&p2), 200);
    assert_eq!(f.token_client.balance(&f.contract_id), 0);
    f.assert_invariant();
}

#[test]
fn test_reclaim_nothing_to_reclaim_when_fully_allocated() {
    let f = TestFixture::new();
    let (quest_id, _, _) = f.create_default_quest(250, 1);
    let deadline = f.client.get_quest(&quest_id).unwrap().deadline;
    let p1 = Address::generate(&f.env);

    f.client.submit_result(&quest_id, &p1, &100);
    f.env.ledger().with_mut(|li| li.timestamp = deadline + 10);

    assert_eq!(
        f.client.try_reclaim(&quest_id),
        Err(Ok(Error::NothingToReclaim))
    );
    f.assert_invariant();
}

#[test]
#[should_panic]
fn test_auth_failure_create_quest_wrong_signer() {
    let env = Env::default();
    env.ledger().with_mut(|li| li.timestamp = 1_000);
    let contract_id = env.register(QuestarContract, ());
    let client = QuestarContractClient::new(&env, &contract_id);

    let issuer = Address::generate(&env);
    let token_id = env.register_stellar_asset_contract_v2(issuer).address();
    let sponsor = Address::generate(&env);
    let impostor = Address::generate(&env);
    let verifier = Address::generate(&env);

    env.mock_all_auths();
    token::StellarAssetClient::new(&env, &token_id).mint(&sponsor, &1_000);

    let commit = compute_commit(
        &env,
        &Bytes::from_slice(&env, b"A"),
        &Bytes::from_slice(&env, b"S"),
    );

    // Only authorize `impostor`, NOT `sponsor` -> must fail sponsor.require_auth().
    env.set_auths(&[]);
    client
        .mock_auths(&[MockAuth {
            address: &impostor,
            invoke: &MockAuthInvoke {
                contract: &contract_id,
                fn_name: "create_quest",
                args: (
                    &sponsor, &token_id, 100_i128, 2_u32, 50_u32, &commit, 2_000_u64, &verifier,
                )
                    .into_val(&env),
                sub_invokes: &[],
            },
        }])
        .create_quest(
            &sponsor, &token_id, &100, &2, &50, &commit, &2_000, &verifier,
        );
}

#[test]
#[should_panic]
fn test_auth_failure_submit_result_non_verifier() {
    let f = TestFixture::new();
    let (quest_id, _, _) = f.create_default_quest(100, 2);
    let player = Address::generate(&f.env);

    // Clear global mock auths and authorize sponsor (not verifier).
    f.env.set_auths(&[]);
    f.client
        .mock_auths(&[MockAuth {
            address: &f.sponsor,
            invoke: &MockAuthInvoke {
                contract: &f.contract_id,
                fn_name: "submit_result",
                args: (quest_id, &player, 90_u32).into_val(&f.env),
                sub_invokes: &[],
            },
        }])
        .submit_result(&quest_id, &player, &90);
}

#[test]
#[should_panic]
fn test_auth_failure_claim_non_player() {
    let f = TestFixture::new();
    let (quest_id, _, _) = f.create_default_quest(100, 2);
    let player = Address::generate(&f.env);
    f.client.submit_result(&quest_id, &player, &95);

    // Authorize verifier instead of player.
    f.env.set_auths(&[]);
    f.client
        .mock_auths(&[MockAuth {
            address: &f.verifier,
            invoke: &MockAuthInvoke {
                contract: &f.contract_id,
                fn_name: "claim",
                args: (quest_id, &player).into_val(&f.env),
                sub_invokes: &[],
            },
        }])
        .claim(&quest_id, &player);
}

#[test]
#[should_panic]
fn test_auth_failure_reclaim_non_sponsor() {
    let f = TestFixture::new();
    let (quest_id, _, _) = f.create_default_quest(100, 2);
    let deadline = f.client.get_quest(&quest_id).unwrap().deadline;
    f.env.ledger().with_mut(|li| li.timestamp = deadline + 1);

    // Authorize verifier instead of sponsor.
    f.env.set_auths(&[]);
    f.client
        .mock_auths(&[MockAuth {
            address: &f.verifier,
            invoke: &MockAuthInvoke {
                contract: &f.contract_id,
                fn_name: "reclaim",
                args: (quest_id,).into_val(&f.env),
                sub_invokes: &[],
            },
        }])
        .reclaim(&quest_id);
}

#[test]
fn test_invariant_across_multiple_quests_and_tokens() {
    let f = TestFixture::new();

    // Second token and second sponsor.
    let issuer_b = Address::generate(&f.env);
    let token_b_id = f.env.register_stellar_asset_contract_v2(issuer_b).address();
    let token_b_client = token::Client::new(&f.env, &token_b_id);
    let token_b_admin = token::StellarAssetClient::new(&f.env, &token_b_id);
    let sponsor_b = Address::generate(&f.env);
    token_b_admin.mint(&sponsor_b, &50_000);

    let (q1, _, _) = f.create_default_quest(100, 3); // Token A: 300
    let (q2, _, _) = f.create_default_quest(250, 2); // Token A: 500

    let commit_b = compute_commit(
        &f.env,
        &Bytes::from_slice(&f.env, b"D,D,A"),
        &Bytes::from_slice(&f.env, b"salt-b"),
    );
    let q3 = f.client.create_quest(
        &sponsor_b,
        &token_b_id,
        &1_000,
        &2,
        &60,
        &commit_b,
        &(f.env.ledger().timestamp() + 7_200),
        &f.verifier,
    ); // Token B: 2_000

    let p1 = Address::generate(&f.env);
    let p2 = Address::generate(&f.env);

    f.client.submit_result(&q1, &p1, &80);
    f.client.submit_result(&q2, &p1, &90);
    f.client.submit_result(&q2, &p2, &95);
    f.client.submit_result(&q3, &p1, &60);

    // Token A: q1 (rem=200, owed=100), q2 (rem=0, owed=500) => rem=200, owed=600, bal=800
    let acc_a = f.client.get_token_accounting(&f.token_id);
    assert_eq!(acc_a.total_remaining_pools, 200);
    assert_eq!(acc_a.total_unclaimed_owed, 600);
    assert_eq!(f.token_client.balance(&f.contract_id), 800);

    // Token B: q3 (rem=1000, owed=1000) => bal=2000
    let acc_b = f.client.get_token_accounting(&token_b_id);
    assert_eq!(acc_b.total_remaining_pools, 1_000);
    assert_eq!(acc_b.total_unclaimed_owed, 1_000);
    assert_eq!(token_b_client.balance(&f.contract_id), 2_000);

    // Claim across both tokens, then reclaim q1 after its deadline.
    f.client.claim(&q2, &p2);
    f.client.claim(&q3, &p1);
    f.env.ledger().with_mut(|li| li.timestamp += 4_000);
    assert_eq!(f.client.reclaim(&q1), 200);

    // Verify both tokens satisfy balance == sum(remaining_pool) + sum(unclaimed_owed).
    let acc_a = f.client.get_token_accounting(&f.token_id);
    assert_eq!(acc_a.total_remaining_pools, 0);
    assert_eq!(acc_a.total_unclaimed_owed, 350); // 100 (q1 p1) + 250 (q2 p1)
    assert_eq!(f.token_client.balance(&f.contract_id), 350);

    let acc_b = f.client.get_token_accounting(&token_b_id);
    assert_eq!(acc_b.total_remaining_pools, 1_000);
    assert_eq!(acc_b.total_unclaimed_owed, 0);
    assert_eq!(token_b_client.balance(&f.contract_id), 1_000);
}

/// Minimal fee-on-transfer mock token used to verify `create_quest` rejects
/// tokens that deliver less than the requested transfer amount.
#[contract]
struct FeeOnTransferToken;

#[contractimpl]
impl FeeOnTransferToken {
    pub fn mint(env: Env, to: Address, amount: i128) {
        let cur: i128 = env.storage().persistent().get(&to).unwrap_or(0);
        env.storage().persistent().set(&to, &(cur + amount));
    }

    pub fn balance(env: Env, id: Address) -> i128 {
        env.storage().persistent().get(&id).unwrap_or(0)
    }

    pub fn transfer(env: Env, from: Address, to: Address, amount: i128) {
        from.require_auth();
        let from_bal: i128 = env.storage().persistent().get(&from).unwrap_or(0);
        assert!(from_bal >= amount, "insufficient balance");
        let to_bal: i128 = env.storage().persistent().get(&to).unwrap_or(0);
        // Skim a 1-unit fee so recipient receives `amount - 1`.
        let delivered = amount - 1;
        env.storage().persistent().set(&from, &(from_bal - amount));
        env.storage().persistent().set(&to, &(to_bal + delivered));
    }
}

#[test]
fn test_create_quest_rejects_fee_on_transfer_token() {
    let env = Env::default();
    env.mock_all_auths();
    env.ledger().with_mut(|li| li.timestamp = 1_000);

    let contract_id = env.register(QuestarContract, ());
    let client = QuestarContractClient::new(&env, &contract_id);

    let fee_token_id = env.register(FeeOnTransferToken, ());
    let fee_token_client = FeeOnTransferTokenClient::new(&env, &fee_token_id);

    let sponsor = Address::generate(&env);
    let verifier = Address::generate(&env);
    fee_token_client.mint(&sponsor, &10_000);

    let commit = compute_commit(
        &env,
        &Bytes::from_slice(&env, b"A,B"),
        &Bytes::from_slice(&env, b"salt"),
    );

    assert_eq!(
        client.try_create_quest(
            &sponsor,
            &fee_token_id,
            &100,
            &3,
            &50,
            &commit,
            &2_000,
            &verifier,
        ),
        Err(Ok(Error::InvariantViolation))
    );
    assert_eq!(client.quest_count(), 0);
}

#[test]
fn test_invariant_violation_detected_on_unexpected_balance_drift() {
    let f = TestFixture::new();
    let (quest_id, answers, salt) = f.create_default_quest(100, 2); // pool = 200
    let deadline = f.client.get_quest(&quest_id).unwrap().deadline;
    let p1 = Address::generate(&f.env);
    let donor = Address::generate(&f.env);
    let drain = Address::generate(&f.env);

    // 1. An unsolicited direct token transfer (donation) to the contract must NOT break any call.
    f.token_admin.mint(&donor, &50);
    f.token_client.transfer(&donor, &f.contract_id, &50);
    assert_eq!(f.token_client.balance(&f.contract_id), 250);

    // submit_result, claim, reveal, reclaim, and creating another quest must all keep working.
    f.client.submit_result(&quest_id, &p1, &90);
    assert_eq!(f.client.claim(&quest_id, &p1), 100);

    f.env.ledger().with_mut(|li| li.timestamp = deadline + 1);
    f.client.reveal(&quest_id, &answers, &salt);
    assert_eq!(f.client.reclaim(&quest_id), 100); // only sweeps q1 remaining_pool, never donated tokens
    assert_eq!(f.token_client.balance(&f.contract_id), 50); // donated surplus remains intact

    // Creating a new quest while donated surplus is present succeeds (delta == 300).
    let (quest_id_2, _, _) = f.create_default_quest(150, 2); // pool = 300, future deadline
    assert_eq!(f.token_client.balance(&f.contract_id), 350); // 300 (q2) + 50 (donated)

    // 2. An actual accounting shortfall (balance < remaining_pools + unclaimed_owed) MUST fail.
    // Submit one passing player on quest_id_2 (rem=150, owed=150, total liabilities=300).
    let p2 = Address::generate(&f.env);
    let p3 = Address::generate(&f.env);
    f.client.submit_result(&quest_id_2, &p2, &90);

    // Drain the 50 donated surplus plus 1 unit of accounted liability -> 299 < 300.
    f.token_client.transfer(&f.contract_id, &drain, &51);
    assert_eq!(f.token_client.balance(&f.contract_id), 299);

    // submit_result, claim, and reclaim must all reject with InvariantViolation.
    assert_eq!(
        f.client.try_submit_result(&quest_id_2, &p3, &90),
        Err(Ok(Error::InvariantViolation))
    );
    assert_eq!(
        f.client.try_claim(&quest_id_2, &p2),
        Err(Ok(Error::InvariantViolation))
    );

    let deadline_2 = f.client.get_quest(&quest_id_2).unwrap().deadline;
    f.env.ledger().with_mut(|li| li.timestamp = deadline_2 + 1);
    assert_eq!(
        f.client.try_reclaim(&quest_id_2),
        Err(Ok(Error::InvariantViolation))
    );
}

/// Deterministic XorShift64 PRNG for reproducible property-style state-machine testing.
struct XorShift64(u64);

impl XorShift64 {
    fn next_u64(&mut self) -> u64 {
        let mut x = self.0;
        x ^= x << 13;
        x ^= x >> 7;
        x ^= x << 17;
        self.0 = x;
        x
    }

    fn gen_range(&mut self, upper: u64) -> u64 {
        self.next_u64() % upper
    }
}

/// Shadow model tracking exact per-quest accounting for the property-style test.
struct ShadowQuest {
    id: u64,
    token_idx: usize,
    total_funded: i128,
    total_paid_out: i128,
    total_reclaimed: i128,
    answers: Bytes,
    salt: Bytes,
}

/// Property-style state-machine test executing 25 randomized traces x 30 actions
/// (= 750 state transitions) across multiple tokens, sponsors, verifiers, and
/// players, asserting the accounting and fund-conservation invariants after EVERY
/// operation (both succeeding and failing).
#[test]
fn test_property_balance_invariant_randomized_traces() {
    const NUM_TRACES: u64 = 25;
    const STEPS_PER_TRACE: usize = 30;

    for seed in 1..=NUM_TRACES {
        let mut rng = XorShift64(seed.wrapping_mul(0x9E37_79B9_7F4A_7C15) | 1);

        let env = Env::default();
        env.mock_all_auths();
        env.ledger().with_mut(|li| {
            li.timestamp = 1_000;
            li.sequence_number = 100;
        });

        let contract_id = env.register(QuestarContract, ());
        let client = QuestarContractClient::new(&env, &contract_id);

        // Two independent tokens.
        let mut token_ids: Vec<Address> = Vec::new();
        let mut token_clients: Vec<token::Client<'_>> = Vec::new();
        let mut token_admins: Vec<token::StellarAssetClient<'_>> = Vec::new();
        for _ in 0..2 {
            let issuer = Address::generate(&env);
            let tid = env.register_stellar_asset_contract_v2(issuer).address();
            token_clients.push(token::Client::new(&env, &tid));
            token_admins.push(token::StellarAssetClient::new(&env, &tid));
            token_ids.push(tid);
        }

        let sponsors: Vec<Address> = (0..3).map(|_| Address::generate(&env)).collect();
        let verifiers: Vec<Address> = (0..2).map(|_| Address::generate(&env)).collect();
        let players: Vec<Address> = (0..8).map(|_| Address::generate(&env)).collect();

        for s in &sponsors {
            for admin in &token_admins {
                admin.mint(s, &1_000_000_000);
            }
        }

        let mut quests: Vec<ShadowQuest> = Vec::new();
        let mut total_funded_per_token = [0_i128; 2];
        let mut total_donated_per_token = [0_i128; 2];
        let mut total_claimed_per_token = [0_i128; 2];
        let mut total_reclaimed_per_token = [0_i128; 2];

        for step in 0..STEPS_PER_TRACE {
            let op = if quests.is_empty() {
                0
            } else {
                rng.gen_range(11)
            };

            match op {
                // 0..=1: create_quest (20% weight)
                0..=1 => {
                    let token_idx = rng.gen_range(2) as usize;
                    let sponsor = &sponsors[rng.gen_range(sponsors.len() as u64) as usize];
                    let verifier = &verifiers[rng.gen_range(verifiers.len() as u64) as usize];
                    let reward = (rng.gen_range(10) as i128 + 1) * 50;
                    let max_winners = rng.gen_range(5) as u32 + 1;
                    let threshold = (rng.gen_range(5) as u32 + 1) * 20;
                    let now = env.ledger().timestamp();
                    let deadline = now + rng.gen_range(500) + 10;

                    let ans_byte = (step as u8).wrapping_add(seed as u8);
                    let answers = Bytes::from_slice(&env, &[ans_byte, ans_byte ^ 0x5A, 42]);
                    let salt = Bytes::from_slice(&env, &[seed as u8, step as u8, 0xFF]);
                    let commit = compute_commit(&env, &answers, &salt);

                    if let Ok(Ok(qid)) = client.try_create_quest(
                        sponsor,
                        &token_ids[token_idx],
                        &reward,
                        &max_winners,
                        &threshold,
                        &commit,
                        &deadline,
                        verifier,
                    ) {
                        let pool = reward * i128::from(max_winners);
                        total_funded_per_token[token_idx] += pool;
                        quests.push(ShadowQuest {
                            id: qid,
                            token_idx,
                            total_funded: pool,
                            total_paid_out: 0,
                            total_reclaimed: 0,
                            answers,
                            salt,
                        });
                    }
                }
                // 2..=4: submit_result (30% weight)
                2..=4 => {
                    let q_idx = rng.gen_range(quests.len() as u64) as usize;
                    let qid = quests[q_idx].id;
                    let player = &players[rng.gen_range(players.len() as u64) as usize];
                    let score = rng.gen_range(120) as u32;
                    let _ = client.try_submit_result(&qid, player, &score);
                }
                // 5..=6: claim (20% weight)
                5..=6 => {
                    let q_idx = rng.gen_range(quests.len() as u64) as usize;
                    let qid = quests[q_idx].id;
                    let player = &players[rng.gen_range(players.len() as u64) as usize];
                    if let Ok(Ok(payout)) = client.try_claim(&qid, player) {
                        quests[q_idx].total_paid_out += payout;
                        total_claimed_per_token[quests[q_idx].token_idx] += payout;
                    }
                }
                // 7: reveal (10% weight, half valid / half intentionally invalid)
                7 => {
                    let q_idx = rng.gen_range(quests.len() as u64) as usize;
                    let qid = quests[q_idx].id;
                    if rng.gen_range(2) == 0 {
                        let _ =
                            client.try_reveal(&qid, &quests[q_idx].answers, &quests[q_idx].salt);
                    } else {
                        let bad = Bytes::from_slice(&env, b"bad");
                        let _ = client.try_reveal(&qid, &bad, &quests[q_idx].salt);
                    }
                }
                // 8: reclaim (10% weight)
                8 => {
                    let q_idx = rng.gen_range(quests.len() as u64) as usize;
                    let qid = quests[q_idx].id;
                    if let Ok(Ok(amount)) = client.try_reclaim(&qid) {
                        quests[q_idx].total_reclaimed += amount;
                        total_reclaimed_per_token[quests[q_idx].token_idx] += amount;
                    }
                }
                // 9: advance ledger timestamp
                9 => {
                    let delta = rng.gen_range(300) + 1;
                    env.ledger().with_mut(|li| li.timestamp += delta);
                }
                // 10: unsolicited direct token donation to the contract
                _ => {
                    let token_idx = rng.gen_range(2) as usize;
                    let donation = rng.gen_range(25) as i128 + 1;
                    token_admins[token_idx].mint(&contract_id, &donation);
                    total_donated_per_token[token_idx] += donation;
                }
            }

            // Assert ALL invariants after every single operation!
            let mut sum_rem_per_token = [0_i128; 2];
            let mut sum_owed_per_token = [0_i128; 2];

            for sq in &quests {
                let q = client.get_quest(&sq.id).unwrap();
                assert!(q.remaining_pool >= 0);
                assert!(q.unclaimed_owed >= 0);
                assert!(q.winners_claimed <= q.winners_reserved);
                assert!(q.winners_reserved <= q.max_winners);
                assert_eq!(
                    q.unclaimed_owed,
                    i128::from(q.winners_reserved - q.winners_claimed) * q.reward_per_pass,
                    "unclaimed_owed mismatch on seed={seed}, step={step}, quest={}",
                    sq.id
                );
                assert_eq!(
                    q.remaining_pool + q.unclaimed_owed + sq.total_paid_out + sq.total_reclaimed,
                    sq.total_funded,
                    "per-quest fund conservation violated on seed={seed}, step={step}, quest={}",
                    sq.id
                );
                sum_rem_per_token[sq.token_idx] += q.remaining_pool;
                sum_owed_per_token[sq.token_idx] += q.unclaimed_owed;
            }

            for t in 0..2 {
                let acc = client.get_token_accounting(&token_ids[t]);
                let bal = token_clients[t].balance(&contract_id);

                assert_eq!(
                    acc.total_remaining_pools, sum_rem_per_token[t],
                    "remaining_pool aggregate mismatch on seed={seed}, step={step}, token={t}"
                );
                assert_eq!(
                    acc.total_unclaimed_owed, sum_owed_per_token[t],
                    "unclaimed_owed aggregate mismatch on seed={seed}, step={step}, token={t}"
                );
                assert!(
                    bal >= acc.total_remaining_pools + acc.total_unclaimed_owed,
                    "solvency invariant violated on seed={seed}, step={step}, token={t}"
                );
                assert_eq!(
                    bal,
                    acc.total_remaining_pools
                        + acc.total_unclaimed_owed
                        + total_donated_per_token[t],
                    "exact balance + donations mismatch on seed={seed}, step={step}, token={t}"
                );
                assert_eq!(
                    total_funded_per_token[t] + total_donated_per_token[t],
                    bal + total_claimed_per_token[t] + total_reclaimed_per_token[t],
                    "global token conservation violated on seed={seed}, step={step}, token={t}"
                );
            }
        }
    }
}
