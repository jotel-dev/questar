#![cfg(test)]

use soroban_sdk::{
    contract, contractimpl,
    testutils::{
        storage::{Instance as _, Persistent as _},
        Address as _, Ledger as _, MockAuth, MockAuthInvoke,
    },
    token::{Client as TokenClient, StellarAssetClient},
    Address, Bytes, BytesN, Env, IntoVal,
};

use crate::errors::Error;
use crate::storage::{DataKey, INSTANCE_TTL_EXTEND_TO, PERSISTENT_TTL_EXTEND_TO};
use crate::types::{RoundStatus, TokenAccounting};
use crate::{QuestarContract, QuestarContractClient, TIMEOUT_SECONDS};

const XLM: i128 = 10_000_000;

struct Fixture<'a> {
    admin: Address,
    verifier: Address,
    player1: Address,
    player2: Address,
    player3: Address,
    token_addr: Address,
    token: TokenClient<'a>,
    token_admin: StellarAssetClient<'a>,
    contract_id: Address,
    client: QuestarContractClient<'a>,
}

fn setup_env() -> Env {
    let env = Env::default();
    env.mock_all_auths();
    env.ledger().with_mut(|li| {
        li.timestamp = 1_700_000_000;
        li.sequence_number = 100;
        // Ensure max_entry_ttl accommodates 120-day persistent TTL extensions in tests.
        li.max_entry_ttl = 3_110_400;
    });
    env
}

fn sample_commitment(env: &Env, round_id: u64) -> BytesN<32> {
    let mut preimage = Bytes::from_slice(env, b"questar:v1:round:");
    preimage.append(&Bytes::from_slice(env, &round_id.to_be_bytes()));
    preimage.append(&Bytes::from_slice(env, b":questions:answers:salt"));
    env.crypto().sha256(&preimage).into()
}

fn commit_and_resolve(
    env: &Env,
    client: &QuestarContractClient<'_>,
    round_id: u64,
    score: u32,
) -> i128 {
    let hash = sample_commitment(env, round_id);
    client.commit_round(&round_id, &hash);
    client.resolve(&round_id, &score)
}

fn setup<'a>(env: &'a Env, min_stake: i128, max_stake: i128, initial_pool: i128) -> Fixture<'a> {
    let admin = Address::generate(env);
    let verifier = Address::generate(env);
    let player1 = Address::generate(env);
    let player2 = Address::generate(env);
    let player3 = Address::generate(env);

    let sac_admin = Address::generate(env);
    let sac = env.register_stellar_asset_contract_v2(sac_admin);
    let token_addr = sac.address();
    let token = TokenClient::new(env, &token_addr);
    let token_admin = StellarAssetClient::new(env, &token_addr);

    let contract_id = env.register(QuestarContract, (&admin, &verifier));
    let client = QuestarContractClient::new(env, &contract_id);

    token_admin.mint(&admin, &(initial_pool + 5_000 * XLM));
    token_admin.mint(&player1, &(1_000 * XLM));
    token_admin.mint(&player2, &(1_000 * XLM));
    token_admin.mint(&player3, &(1_000 * XLM));

    client.set_token_config(&token_addr, &true, &min_stake, &max_stake);
    if initial_pool > 0 {
        client.fund_pool(&admin, &token_addr, &initial_pool);
    }

    Fixture {
        admin,
        verifier,
        player1,
        player2,
        player3,
        token_addr,
        token,
        token_admin,
        contract_id,
        client,
    }
}

fn assert_solvency_invariant(f: &Fixture<'_>) {
    let acc = f.client.get_accounting(&f.token_addr);
    let bal = f.token.balance(&f.contract_id);
    assert!(acc.pool >= 0 && acc.locked >= 0 && acc.owed >= 0);
    assert!(
        bal >= acc.pool + acc.locked + acc.owed,
        "invariant broken: balance={} < pool={} + locked={} + owed={}",
        bal,
        acc.pool,
        acc.locked,
        acc.owed
    );
}

#[test]
fn test_constructor_sets_config() {
    let env = setup_env();
    let f = setup(&env, XLM, 100 * XLM, 500 * XLM);

    let cfg = f.client.get_config();
    assert_eq!(cfg.admin, f.admin);
    assert_eq!(cfg.verifier, f.verifier);
    assert_eq!(cfg.timeout_seconds, TIMEOUT_SECONDS);
    assert_eq!(f.client.round_count(), 0);
    assert!(f.client.is_token_allowed(&f.token_addr));
}

#[test]
fn test_commit_round_stores_commitment_extends_ttl_and_rejects_duplicate() {
    let env = setup_env();
    let f = setup(&env, XLM, 50 * XLM, 200 * XLM);

    let r1 = f.client.stake(&f.player1, &f.token_addr, &(10 * XLM));
    assert_eq!(f.client.get_commitment(&r1), None);

    let hash = sample_commitment(&env, r1);
    f.client.commit_round(&r1, &hash);
    assert_eq!(f.client.get_commitment(&r1), Some(hash.clone()));

    // Verify persistent TTL was extended for RoundCommitment.
    env.as_contract(&f.contract_id, || {
        let ttl = env
            .storage()
            .persistent()
            .get_ttl(&DataKey::RoundCommitment(r1));
        assert!(
            ttl >= PERSISTENT_TTL_EXTEND_TO,
            "commitment ttl {} < {}",
            ttl,
            PERSISTENT_TTL_EXTEND_TO
        );
    });

    // Second commit on the same round must be rejected.
    let other_hash = sample_commitment(&env, r1 + 999);
    assert_eq!(
        f.client.try_commit_round(&r1, &other_hash),
        Err(Ok(Error::RoundAlreadyCommitted))
    );
    assert_eq!(f.client.get_commitment(&r1), Some(hash));
}

#[test]
fn test_resolve_without_commitment_rejected() {
    let env = setup_env();
    let f = setup(&env, XLM, 50 * XLM, 200 * XLM);

    let r1 = f.client.stake(&f.player1, &f.token_addr, &(10 * XLM));

    // Uncommitted round cannot be resolved.
    assert_eq!(
        f.client.try_resolve(&r1, &10),
        Err(Ok(Error::RoundNotCommitted))
    );
    assert_eq!(f.client.get_round(&r1).unwrap().status, RoundStatus::Open);

    // Once committed, resolve succeeds normally.
    let hash = sample_commitment(&env, r1);
    f.client.commit_round(&r1, &hash);
    assert_eq!(f.client.resolve(&r1, &10), 20 * XLM);
    assert_eq!(
        f.client.get_round(&r1).unwrap().status,
        RoundStatus::Resolved
    );
    assert_solvency_invariant(&f);
}

#[test]
fn test_commit_round_rejected_after_timeout_and_on_closed_round() {
    let env = setup_env();
    let f = setup(&env, XLM, 50 * XLM, 200 * XLM);

    let r_resolved = f.client.stake(&f.player1, &f.token_addr, &(10 * XLM));
    let r_uncommitted_timeout = f.client.stake(&f.player2, &f.token_addr, &(10 * XLM));
    let r_committed_timeout = f.client.stake(&f.player3, &f.token_addr, &(10 * XLM));

    let h_resolved = sample_commitment(&env, r_resolved);
    f.client.commit_round(&r_resolved, &h_resolved);
    assert_eq!(f.client.resolve(&r_resolved, &8), 15 * XLM);

    // Committing on an already-resolved round is rejected.
    assert_eq!(
        f.client.try_commit_round(&r_resolved, &h_resolved),
        Err(Ok(Error::RoundAlreadyClosed))
    );

    // Commit r_committed_timeout before timeout, leave r_uncommitted_timeout uncommitted.
    let h_ct = sample_commitment(&env, r_committed_timeout);
    f.client.commit_round(&r_committed_timeout, &h_ct);

    // Advance to exact 7,200-second timeout boundary.
    env.ledger().with_mut(|li| {
        li.timestamp += TIMEOUT_SECONDS;
    });

    // Committing after timeout is rejected.
    let h_late = sample_commitment(&env, r_uncommitted_timeout);
    assert_eq!(
        f.client.try_commit_round(&r_uncommitted_timeout, &h_late),
        Err(Ok(Error::RoundExpired))
    );

    // Both uncommitted and committed open rounds remain eligible for 100% timeout refund.
    assert_eq!(f.client.claim_timeout(&r_uncommitted_timeout), 10 * XLM);
    assert_eq!(f.client.claim_timeout(&r_committed_timeout), 10 * XLM);

    // Committing on a timed-out round is rejected as closed.
    assert_eq!(
        f.client.try_commit_round(&r_uncommitted_timeout, &h_late),
        Err(Ok(Error::RoundAlreadyClosed))
    );
    assert_solvency_invariant(&f);
}

#[test]
fn test_payout_tiers_release_unused_reserve_and_withdraw() {
    let env = setup_env();
    let initial_pool = 1_000 * XLM;
    let f = setup(&env, XLM, 100 * XLM, initial_pool);

    // 10/10 -> 2.0x (stake 10, payout 20, released 0)
    let r1 = f.client.stake(&f.player1, &f.token_addr, &(10 * XLM));
    assert_eq!(
        f.client.get_accounting(&f.token_addr),
        TokenAccounting {
            pool: 990 * XLM,
            locked: 20 * XLM,
            owed: 0,
        }
    );
    let p1 = commit_and_resolve(&env, &f.client, r1, 10);
    assert_eq!(p1, 20 * XLM);
    assert_eq!(
        f.client.get_accounting(&f.token_addr),
        TokenAccounting {
            pool: 990 * XLM,
            locked: 0,
            owed: 20 * XLM,
        }
    );

    // 9/10 -> 1.5x (stake 10, payout 15, released 5)
    let r2 = f.client.stake(&f.player1, &f.token_addr, &(10 * XLM));
    let p2 = commit_and_resolve(&env, &f.client, r2, 9);
    assert_eq!(p2, 15 * XLM);

    // 8/10 -> 1.5x (stake 10, payout 15, released 5)
    let r3 = f.client.stake(&f.player1, &f.token_addr, &(10 * XLM));
    let p3 = commit_and_resolve(&env, &f.client, r3, 8);
    assert_eq!(p3, 15 * XLM);

    // 7/10 -> 1.2x (stake 10, payout 12, released 8)
    let r4 = f.client.stake(&f.player1, &f.token_addr, &(10 * XLM));
    let p4 = commit_and_resolve(&env, &f.client, r4, 7);
    assert_eq!(p4, 12 * XLM);

    // 6/10 -> 0.0x (stake 10, payout 0, released 20 -> pool gains +10 net)
    let r5 = f.client.stake(&f.player1, &f.token_addr, &(10 * XLM));
    let p5 = commit_and_resolve(&env, &f.client, r5, 6);
    assert_eq!(p5, 0);

    // 0/10 -> 0.0x (stake 10, payout 0, released 20 -> pool gains +10 net)
    let r6 = f.client.stake(&f.player1, &f.token_addr, &(10 * XLM));
    let p6 = commit_and_resolve(&env, &f.client, r6, 0);
    assert_eq!(p6, 0);

    // Invalid score > 10 rejected even after commit
    let r7 = f.client.stake(&f.player1, &f.token_addr, &(10 * XLM));
    f.client.commit_round(&r7, &sample_commitment(&env, r7));
    assert_eq!(f.client.try_resolve(&r7, &11), Err(Ok(Error::InvalidScore)));
    // Round 7 is still open and can still be resolved cleanly
    assert_eq!(f.client.resolve(&r7, &5), 0);

    let total_owed = 20 * XLM + 15 * XLM + 15 * XLM + 12 * XLM;
    assert_eq!(f.client.get_owed(&f.player1, &f.token_addr), total_owed);

    let bal_before = f.token.balance(&f.player1);
    let withdrawn = f.client.withdraw(&f.player1, &f.token_addr);
    assert_eq!(withdrawn, total_owed);
    assert_eq!(f.token.balance(&f.player1), bal_before + total_owed);
    assert_eq!(f.client.get_owed(&f.player1, &f.token_addr), 0);

    // Second withdraw fails with NothingToWithdraw
    assert_eq!(
        f.client.try_withdraw(&f.player1, &f.token_addr),
        Err(Ok(Error::NothingToWithdraw))
    );

    // Final pool check: 1000 - 10 (10/10) - 5 (9/10) - 5 (8/10) - 2 (7/10) + 10 + 10 + 10 = 1008
    assert_eq!(
        f.client.get_accounting(&f.token_addr),
        TokenAccounting {
            pool: 1_008 * XLM,
            locked: 0,
            owed: 0,
        }
    );
    assert_solvency_invariant(&f);
}

#[test]
fn test_min_and_max_stake_limits_enforced() {
    let env = setup_env();
    let f = setup(&env, 5 * XLM, 25 * XLM, 500 * XLM);

    // Invalid config bounds rejected
    assert_eq!(
        f.client
            .try_set_token_config(&f.token_addr, &true, &0, &(10 * XLM)),
        Err(Ok(Error::InvalidStakeLimits))
    );
    assert_eq!(
        f.client
            .try_set_token_config(&f.token_addr, &true, &(20 * XLM), &(10 * XLM)),
        Err(Ok(Error::InvalidStakeLimits))
    );

    // Below min_stake rejected
    assert_eq!(
        f.client.try_stake(&f.player1, &f.token_addr, &(4 * XLM)),
        Err(Ok(Error::StakeBelowMin))
    );

    // Above max_stake rejected
    assert_eq!(
        f.client.try_stake(&f.player1, &f.token_addr, &(26 * XLM)),
        Err(Ok(Error::StakeAboveMax))
    );

    // Exact min_stake and max_stake succeed
    let r_min = f.client.stake(&f.player1, &f.token_addr, &(5 * XLM));
    let r_max = f.client.stake(&f.player2, &f.token_addr, &(25 * XLM));
    assert_eq!(f.client.get_round(&r_min).unwrap().stake, 5 * XLM);
    assert_eq!(f.client.get_round(&r_max).unwrap().stake, 25 * XLM);
    assert_solvency_invariant(&f);
}

#[test]
fn test_concurrent_stakes_on_small_pool() {
    let env = setup_env();
    // Small pool of 10 XLM, max_stake 10 XLM so we can exercise pool exhaustion directly.
    let f = setup(&env, XLM, 10 * XLM, 10 * XLM);

    // Player 1 stakes 7 XLM -> reserves 14 XLM (7 player + 7 pool), leaving only 3 XLM free in pool.
    let r1 = f.client.stake(&f.player1, &f.token_addr, &(7 * XLM));
    assert_eq!(
        f.client.get_accounting(&f.token_addr),
        TokenAccounting {
            pool: 3 * XLM,
            locked: 14 * XLM,
            owed: 0,
        }
    );

    // Player 2 tries to stake 5 XLM while r1 is open -> must fail even though contract holds 17 XLM.
    assert_eq!(
        f.client.try_stake(&f.player2, &f.token_addr, &(5 * XLM)),
        Err(Ok(Error::InsufficientPoolLiquidity))
    );

    // Player 2 stakes the remaining 3 XLM -> succeeds; pool drops to 0, locked = 20 XLM.
    let r2 = f.client.stake(&f.player2, &f.token_addr, &(3 * XLM));
    assert_eq!(
        f.client.get_accounting(&f.token_addr),
        TokenAccounting {
            pool: 0,
            locked: 20 * XLM,
            owed: 0,
        }
    );

    // Player 3 cannot stake even 1 XLM while pool is fully reserved.
    assert_eq!(
        f.client.try_stake(&f.player3, &f.token_addr, &XLM),
        Err(Ok(Error::InsufficientPoolLiquidity))
    );

    // Resolving r1 at score 7 (1.2x = 8.4 XLM) releases 14 - 8.4 = 5.6 XLM back to pool.
    let payout1 = commit_and_resolve(&env, &f.client, r1, 7);
    assert_eq!(payout1, 84_000_000);
    assert_eq!(
        f.client.get_accounting(&f.token_addr),
        TokenAccounting {
            pool: 56_000_000,
            locked: 6 * XLM,
            owed: 84_000_000,
        }
    );

    // Now Player 3 can stake 5 XLM using the released reserve, while 6 XLM is still too large.
    assert_eq!(
        f.client.try_stake(&f.player3, &f.token_addr, &(6 * XLM)),
        Err(Ok(Error::InsufficientPoolLiquidity))
    );
    let r3 = f.client.stake(&f.player3, &f.token_addr, &(5 * XLM));
    assert_eq!(f.client.get_round(&r3).unwrap().status, RoundStatus::Open);

    // Timing out r2 after 7,200s releases its 3 XLM house reserve back to pool.
    env.ledger().with_mut(|li| {
        li.timestamp += TIMEOUT_SECONDS;
    });
    assert_eq!(f.client.claim_timeout(&r2), 3 * XLM);
    assert_eq!(f.client.get_accounting(&f.token_addr).pool, 36_000_000);
    assert_solvency_invariant(&f);
}

#[test]
fn test_direct_token_transfer_does_not_break_accounting() {
    let env = setup_env();
    let f = setup(&env, XLM, 50 * XLM, 100 * XLM);

    // Unsolicited direct transfer straight to the contract address.
    let donor = Address::generate(&env);
    f.token_admin.mint(&donor, &(250 * XLM));
    f.token.transfer(&donor, &f.contract_id, &(250 * XLM));

    // Contract balance is now 350 XLM, while accounted pool is 100 XLM.
    assert_eq!(f.token.balance(&f.contract_id), 350 * XLM);
    assert_eq!(f.client.get_accounting(&f.token_addr).pool, 100 * XLM);

    // Stake, commit, resolve, withdraw, timeout, and withdraw_pool must all keep working cleanly.
    let r1 = f.client.stake(&f.player1, &f.token_addr, &(20 * XLM));
    let r2 = f.client.stake(&f.player2, &f.token_addr, &(10 * XLM));

    assert_eq!(commit_and_resolve(&env, &f.client, r1, 10), 40 * XLM);
    assert_eq!(f.client.withdraw(&f.player1, &f.token_addr), 40 * XLM);

    env.ledger().with_mut(|li| {
        li.timestamp += TIMEOUT_SECONDS;
    });
    assert_eq!(f.client.claim_timeout(&r2), 10 * XLM);

    // Admin can still withdraw uncommitted pool without touching donated excess or violating invariant.
    assert_eq!(f.client.withdraw_pool(&f.token_addr, &(50 * XLM)), 30 * XLM);
    assert_solvency_invariant(&f);
}

#[test]
fn test_double_resolve_rejected() {
    let env = setup_env();
    let f = setup(&env, XLM, 50 * XLM, 100 * XLM);

    let r1 = f.client.stake(&f.player1, &f.token_addr, &(10 * XLM));
    assert_eq!(commit_and_resolve(&env, &f.client, r1, 10), 20 * XLM);

    // Second resolve must fail and leave accounting untouched.
    assert_eq!(
        f.client.try_resolve(&r1, &10),
        Err(Ok(Error::RoundAlreadyClosed))
    );
    assert_eq!(
        f.client.try_resolve(&r1, &0),
        Err(Ok(Error::RoundAlreadyClosed))
    );
    assert_eq!(f.client.get_owed(&f.player1, &f.token_addr), 20 * XLM);
    assert_solvency_invariant(&f);
}

#[test]
fn test_resolve_rejected_at_and_after_timeout_and_timeout_refund_works() {
    let env = setup_env();
    let f = setup(&env, XLM, 50 * XLM, 100 * XLM);

    let r1 = f.client.stake(&f.player1, &f.token_addr, &(15 * XLM));
    let r2 = f.client.stake(&f.player2, &f.token_addr, &(10 * XLM));
    f.client.commit_round(&r1, &sample_commitment(&env, r1));
    f.client.commit_round(&r2, &sample_commitment(&env, r2));

    // 1 second before timeout: claim_timeout rejected, resolve still allowed.
    env.ledger().with_mut(|li| {
        li.timestamp += TIMEOUT_SECONDS - 1;
    });
    assert_eq!(
        f.client.try_claim_timeout(&r1),
        Err(Ok(Error::TimeoutNotReached))
    );
    assert_eq!(f.client.resolve(&r2, &8), 15 * XLM);

    // Exact 7,200-second boundary: resolve rejected with RoundExpired.
    env.ledger().with_mut(|li| {
        li.timestamp += 1;
    });
    assert_eq!(f.client.try_resolve(&r1, &0), Err(Ok(Error::RoundExpired)));

    // Past timeout: resolve still rejected, while player1 reclaims 100% of stake.
    env.ledger().with_mut(|li| {
        li.timestamp += 600;
    });
    assert_eq!(f.client.try_resolve(&r1, &10), Err(Ok(Error::RoundExpired)));

    let p1_before = f.token.balance(&f.player1);
    let refund = f.client.claim_timeout(&r1);
    assert_eq!(refund, 15 * XLM);
    assert_eq!(f.token.balance(&f.player1), p1_before + 15 * XLM);
    assert_eq!(
        f.client.get_round(&r1).unwrap().status,
        RoundStatus::TimedOut
    );

    // Cannot resolve or refund again after timeout refund.
    assert_eq!(
        f.client.try_resolve(&r1, &10),
        Err(Ok(Error::RoundAlreadyClosed))
    );
    assert_eq!(
        f.client.try_claim_timeout(&r1),
        Err(Ok(Error::RoundAlreadyClosed))
    );

    // Cannot claim timeout on already-resolved r2 even after timeout has elapsed.
    assert_eq!(
        f.client.try_claim_timeout(&r2),
        Err(Ok(Error::RoundAlreadyClosed))
    );

    assert_solvency_invariant(&f);
}

#[test]
fn test_disabling_token_blocks_new_stakes_only() {
    let env = setup_env();
    let f = setup(&env, XLM, 50 * XLM, 200 * XLM);

    let r_resolved = f.client.stake(&f.player1, &f.token_addr, &(10 * XLM));
    let r_to_resolve = f.client.stake(&f.player2, &f.token_addr, &(10 * XLM));
    let r_to_timeout = f.client.stake(&f.player3, &f.token_addr, &(10 * XLM));

    assert_eq!(commit_and_resolve(&env, &f.client, r_resolved, 10), 20 * XLM);

    // Admin disables the token.
    f.client.set_token_allowed(&f.token_addr, &false);
    assert!(!f.client.is_token_allowed(&f.token_addr));

    // 1. New stakes are blocked.
    assert_eq!(
        f.client.try_stake(&f.player1, &f.token_addr, &(10 * XLM)),
        Err(Ok(Error::TokenNotAllowed))
    );

    // 2. Committing and resolving an existing open round still works.
    assert_eq!(
        commit_and_resolve(&env, &f.client, r_to_resolve, 8),
        15 * XLM
    );

    // 3. Withdrawing owed payouts still works.
    assert_eq!(f.client.withdraw(&f.player1, &f.token_addr), 20 * XLM);
    assert_eq!(f.client.withdraw(&f.player2, &f.token_addr), 15 * XLM);

    // 4. Claiming timeout after 7,200s still works.
    env.ledger().with_mut(|li| {
        li.timestamp += TIMEOUT_SECONDS;
    });
    assert_eq!(f.client.claim_timeout(&r_to_timeout), 10 * XLM);

    // 5. Admin can still withdraw remaining uncommitted pool.
    let remaining_pool = f.client.get_accounting(&f.token_addr).pool;
    assert_eq!(f.client.withdraw_pool(&f.token_addr, &remaining_pool), 0);
    assert_solvency_invariant(&f);
}

#[test]
fn test_one_open_round_per_player_per_token_cleared_on_resolve() {
    let env = setup_env();
    let f = setup(&env, XLM, 50 * XLM, 200 * XLM);

    // Register a second token to verify the open-round limit is scoped per-player per-token.
    let token2_admin_addr = Address::generate(&env);
    let token2_sac = env.register_stellar_asset_contract_v2(token2_admin_addr);
    let token2_addr = token2_sac.address();
    let token2_admin = StellarAssetClient::new(&env, &token2_addr);
    token2_admin.mint(&f.admin, &(200 * XLM));
    token2_admin.mint(&f.player1, &(100 * XLM));
    f.client
        .set_token_config(&token2_addr, &true, &XLM, &(50 * XLM));
    f.client.fund_pool(&f.admin, &token2_addr, &(100 * XLM));

    let r1 = f.client.stake(&f.player1, &f.token_addr, &(10 * XLM));
    assert_eq!(
        f.client.get_active_round(&f.player1, &f.token_addr),
        Some(r1)
    );

    // Second open round for the same (player, token) is rejected.
    assert_eq!(
        f.client.try_stake(&f.player1, &f.token_addr, &(10 * XLM)),
        Err(Ok(Error::ActiveRoundExists))
    );

    // Same player can still open a round in a different token.
    let r_token2 = f.client.stake(&f.player1, &token2_addr, &(10 * XLM));
    assert_eq!(
        f.client.get_active_round(&f.player1, &token2_addr),
        Some(r_token2)
    );

    // Resolving r1 clears the active round slot so player1 can stake again in XLM.
    assert_eq!(commit_and_resolve(&env, &f.client, r1, 9), 15 * XLM);
    assert_eq!(f.client.get_active_round(&f.player1, &f.token_addr), None);

    let r2 = f.client.stake(&f.player1, &f.token_addr, &(10 * XLM));
    assert_eq!(
        f.client.get_active_round(&f.player1, &f.token_addr),
        Some(r2)
    );
    assert_solvency_invariant(&f);
}

#[test]
fn test_one_open_round_per_player_per_token_cleared_on_timeout() {
    let env = setup_env();
    let f = setup(&env, XLM, 50 * XLM, 200 * XLM);

    let r1 = f.client.stake(&f.player1, &f.token_addr, &(10 * XLM));
    assert_eq!(
        f.client.get_active_round(&f.player1, &f.token_addr),
        Some(r1)
    );

    assert_eq!(
        f.client.try_stake(&f.player1, &f.token_addr, &(5 * XLM)),
        Err(Ok(Error::ActiveRoundExists))
    );

    // Advance past timeout and reclaim stake.
    env.ledger().with_mut(|li| {
        li.timestamp += TIMEOUT_SECONDS;
    });
    assert_eq!(f.client.claim_timeout(&r1), 10 * XLM);
    assert_eq!(f.client.get_active_round(&f.player1, &f.token_addr), None);

    // Player1 can open a fresh round in the same token after timeout refund.
    let r2 = f.client.stake(&f.player1, &f.token_addr, &(10 * XLM));
    assert_eq!(
        f.client.get_active_round(&f.player1, &f.token_addr),
        Some(r2)
    );
    assert_solvency_invariant(&f);
}

#[test]
fn test_ttl_extended_for_instance_rounds_accounting_and_owed() {
    let env = setup_env();
    let f = setup(&env, XLM, 50 * XLM, 200 * XLM);

    let r1 = f.client.stake(&f.player1, &f.token_addr, &(10 * XLM));

    // Verify ActiveRound persistent TTL is extended while the round is open.
    env.as_contract(&f.contract_id, || {
        let active_ttl = env.storage().persistent().get_ttl(&DataKey::ActiveRound(
            f.player1.clone(),
            f.token_addr.clone(),
        ));
        assert!(
            active_ttl >= PERSISTENT_TTL_EXTEND_TO,
            "active round ttl {} < {}",
            active_ttl,
            PERSISTENT_TTL_EXTEND_TO
        );
    });

    assert_eq!(commit_and_resolve(&env, &f.client, r1, 10), 20 * XLM);

    env.as_contract(&f.contract_id, || {
        let instance_ttl = env.storage().instance().get_ttl();
        assert!(
            instance_ttl >= INSTANCE_TTL_EXTEND_TO,
            "instance ttl {} < {}",
            instance_ttl,
            INSTANCE_TTL_EXTEND_TO
        );

        let accounting_ttl = env
            .storage()
            .persistent()
            .get_ttl(&DataKey::TokenAccounting(f.token_addr.clone()));
        assert!(
            accounting_ttl >= PERSISTENT_TTL_EXTEND_TO,
            "accounting ttl {} < {}",
            accounting_ttl,
            PERSISTENT_TTL_EXTEND_TO
        );

        let round_ttl = env.storage().persistent().get_ttl(&DataKey::Round(r1));
        assert!(
            round_ttl >= PERSISTENT_TTL_EXTEND_TO,
            "round ttl {} < {}",
            round_ttl,
            PERSISTENT_TTL_EXTEND_TO
        );

        let owed_ttl = env.storage().persistent().get_ttl(&DataKey::PlayerOwed(
            f.player1.clone(),
            f.token_addr.clone(),
        ));
        assert!(
            owed_ttl >= PERSISTENT_TTL_EXTEND_TO,
            "owed ttl {} < {}",
            owed_ttl,
            PERSISTENT_TTL_EXTEND_TO
        );
    });
}

#[test]
fn test_withdraw_pool_cannot_touch_locked_or_owed() {
    let env = setup_env();
    let f = setup(&env, XLM, 50 * XLM, 100 * XLM);

    let r1 = f.client.stake(&f.player1, &f.token_addr, &(30 * XLM));
    let r2 = f.client.stake(&f.player2, &f.token_addr, &(20 * XLM));
    assert_eq!(commit_and_resolve(&env, &f.client, r2, 10), 40 * XLM);
    // pool = 100 - 30 - 20 = 50, locked = 60, owed = 40

    assert_eq!(
        f.client.try_withdraw_pool(&f.token_addr, &(51 * XLM)),
        Err(Ok(Error::InsufficientPoolLiquidity))
    );
    assert_eq!(f.client.withdraw_pool(&f.token_addr, &(50 * XLM)), 0);

    // Both r1 (locked) and player2 (owed) remain completely solvent.
    assert_eq!(commit_and_resolve(&env, &f.client, r1, 10), 60 * XLM);
    assert_eq!(f.client.withdraw(&f.player1, &f.token_addr), 60 * XLM);
    assert_eq!(f.client.withdraw(&f.player2, &f.token_addr), 40 * XLM);
    assert_solvency_invariant(&f);
}

#[test]
fn test_multi_token_isolation() {
    let env = setup_env();
    let f = setup(&env, XLM, 50 * XLM, 100 * XLM);

    let token2_admin_addr = Address::generate(&env);
    let token2_sac = env.register_stellar_asset_contract_v2(token2_admin_addr);
    let token2_addr = token2_sac.address();
    let token2 = TokenClient::new(&env, &token2_addr);
    let token2_admin = StellarAssetClient::new(&env, &token2_addr);

    token2_admin.mint(&f.admin, &(500 * XLM));
    token2_admin.mint(&f.player1, &(100 * XLM));
    f.client
        .set_token_config(&token2_addr, &true, &(2 * XLM), &(20 * XLM));
    f.client.fund_pool(&f.admin, &token2_addr, &(50 * XLM));

    let r_xlm = f.client.stake(&f.player1, &f.token_addr, &(10 * XLM));
    let r_token2 = f.client.stake(&f.player1, &token2_addr, &(5 * XLM));

    assert_eq!(commit_and_resolve(&env, &f.client, r_xlm, 10), 20 * XLM);
    assert_eq!(commit_and_resolve(&env, &f.client, r_token2, 7), 6 * XLM);

    assert_eq!(f.client.get_owed(&f.player1, &f.token_addr), 20 * XLM);
    assert_eq!(f.client.get_owed(&f.player1, &token2_addr), 6 * XLM);

    assert_eq!(f.client.withdraw(&f.player1, &token2_addr), 6 * XLM);
    assert_eq!(f.client.get_owed(&f.player1, &f.token_addr), 20 * XLM);
    assert_eq!(token2.balance(&f.contract_id), 49 * XLM);
    assert_solvency_invariant(&f);
}

#[test]
#[should_panic]
fn test_auth_non_verifier_cannot_commit_round() {
    let env = Env::default();
    env.ledger().with_mut(|li| {
        li.timestamp = 1_700_000_000;
        li.max_entry_ttl = 3_110_400;
    });

    let admin = Address::generate(&env);
    let verifier = Address::generate(&env);
    let player = Address::generate(&env);
    let sac_admin = Address::generate(&env);
    let sac = env.register_stellar_asset_contract_v2(sac_admin);
    let token_addr = sac.address();
    let token_admin = StellarAssetClient::new(&env, &token_addr);

    let contract_id = env.register(QuestarContract, (&admin, &verifier));
    let client = QuestarContractClient::new(&env, &contract_id);

    env.mock_all_auths();
    token_admin.mint(&admin, &(200 * XLM));
    token_admin.mint(&player, &(100 * XLM));
    client.set_token_config(&token_addr, &true, &XLM, &(50 * XLM));
    client.fund_pool(&admin, &token_addr, &(100 * XLM));
    let r1 = client.stake(&player, &token_addr, &(10 * XLM));
    let hash = sample_commitment(&env, r1);

    // Mock auth only for `player`, NOT `verifier`: must panic on require_auth().
    env.set_auths(&[]);
    client
        .mock_auths(&[MockAuth {
            address: &player,
            invoke: &MockAuthInvoke {
                contract: &contract_id,
                fn_name: "commit_round",
                args: (r1, hash.clone()).into_val(&env),
                sub_invokes: &[],
            },
        }])
        .commit_round(&r1, &hash);
}

#[test]
#[should_panic]
fn test_auth_non_verifier_cannot_resolve() {
    let env = Env::default();
    env.ledger().with_mut(|li| {
        li.timestamp = 1_700_000_000;
        li.max_entry_ttl = 3_110_400;
    });

    let admin = Address::generate(&env);
    let verifier = Address::generate(&env);
    let player = Address::generate(&env);
    let sac_admin = Address::generate(&env);
    let sac = env.register_stellar_asset_contract_v2(sac_admin);
    let token_addr = sac.address();
    let token_admin = StellarAssetClient::new(&env, &token_addr);

    let contract_id = env.register(QuestarContract, (&admin, &verifier));
    let client = QuestarContractClient::new(&env, &contract_id);

    env.mock_all_auths();
    token_admin.mint(&admin, &(200 * XLM));
    token_admin.mint(&player, &(100 * XLM));
    client.set_token_config(&token_addr, &true, &XLM, &(50 * XLM));
    client.fund_pool(&admin, &token_addr, &(100 * XLM));
    let r1 = client.stake(&player, &token_addr, &(10 * XLM));
    client.commit_round(&r1, &sample_commitment(&env, r1));

    // Mock auth only for `player`, NOT `verifier`: must panic on require_auth().
    env.set_auths(&[]);
    client
        .mock_auths(&[MockAuth {
            address: &player,
            invoke: &MockAuthInvoke {
                contract: &contract_id,
                fn_name: "resolve",
                args: (r1, 10u32).into_val(&env),
                sub_invokes: &[],
            },
        }])
        .resolve(&r1, &10);
}

#[test]
#[should_panic]
fn test_auth_non_player_cannot_claim_timeout() {
    let env = Env::default();
    env.ledger().with_mut(|li| {
        li.timestamp = 1_700_000_000;
        li.max_entry_ttl = 3_110_400;
    });

    let admin = Address::generate(&env);
    let verifier = Address::generate(&env);
    let player = Address::generate(&env);
    let attacker = Address::generate(&env);
    let sac_admin = Address::generate(&env);
    let sac = env.register_stellar_asset_contract_v2(sac_admin);
    let token_addr = sac.address();
    let token_admin = StellarAssetClient::new(&env, &token_addr);

    let contract_id = env.register(QuestarContract, (&admin, &verifier));
    let client = QuestarContractClient::new(&env, &contract_id);

    env.mock_all_auths();
    token_admin.mint(&admin, &(200 * XLM));
    token_admin.mint(&player, &(100 * XLM));
    client.set_token_config(&token_addr, &true, &XLM, &(50 * XLM));
    client.fund_pool(&admin, &token_addr, &(100 * XLM));
    let r1 = client.stake(&player, &token_addr, &(10 * XLM));

    env.ledger().with_mut(|li| {
        li.timestamp += TIMEOUT_SECONDS;
    });

    env.set_auths(&[]);
    client
        .mock_auths(&[MockAuth {
            address: &attacker,
            invoke: &MockAuthInvoke {
                contract: &contract_id,
                fn_name: "claim_timeout",
                args: (r1,).into_val(&env),
                sub_invokes: &[],
            },
        }])
        .claim_timeout(&r1);
}

#[test]
#[should_panic]
fn test_auth_non_admin_cannot_withdraw_pool() {
    let env = Env::default();
    env.ledger().with_mut(|li| {
        li.timestamp = 1_700_000_000;
        li.max_entry_ttl = 3_110_400;
    });

    let admin = Address::generate(&env);
    let verifier = Address::generate(&env);
    let attacker = Address::generate(&env);
    let sac_admin = Address::generate(&env);
    let sac = env.register_stellar_asset_contract_v2(sac_admin);
    let token_addr = sac.address();
    let token_admin = StellarAssetClient::new(&env, &token_addr);

    let contract_id = env.register(QuestarContract, (&admin, &verifier));
    let client = QuestarContractClient::new(&env, &contract_id);

    env.mock_all_auths();
    token_admin.mint(&admin, &(200 * XLM));
    client.set_token_config(&token_addr, &true, &XLM, &(50 * XLM));
    client.fund_pool(&admin, &token_addr, &(100 * XLM));

    env.set_auths(&[]);
    client
        .mock_auths(&[MockAuth {
            address: &attacker,
            invoke: &MockAuthInvoke {
                contract: &contract_id,
                fn_name: "withdraw_pool",
                args: (token_addr.clone(), 10 * XLM).into_val(&env),
                sub_invokes: &[],
            },
        }])
        .withdraw_pool(&token_addr, &(10 * XLM));
}

/// Minimal fee-on-transfer token stub to verify `transfer_in_exact` rejects deficient transfers.
#[contract]
pub struct FeeToken;

#[contractimpl]
impl FeeToken {
    pub fn balance(env: Env, id: Address) -> i128 {
        env.storage().instance().get(&id).unwrap_or(0)
    }

    pub fn mint(env: Env, to: Address, amount: i128) {
        let cur: i128 = env.storage().instance().get(&to).unwrap_or(0);
        env.storage().instance().set(&to, &(cur + amount));
    }

    pub fn transfer(env: Env, from: Address, to: Address, amount: i128) {
        let from_bal: i128 = env.storage().instance().get(&from).unwrap_or(0);
        let to_bal: i128 = env.storage().instance().get(&to).unwrap_or(0);
        env.storage().instance().set(&from, &(from_bal - amount));
        // Deliver 10% less than requested to simulate a fee-on-transfer token.
        let delivered = amount - (amount / 10);
        env.storage().instance().set(&to, &(to_bal + delivered));
    }
}

#[test]
fn test_fee_on_transfer_token_rejected() {
    let env = setup_env();
    let admin = Address::generate(&env);
    let verifier = Address::generate(&env);
    let fee_token_id = env.register(FeeToken, ());
    let fee_token = FeeTokenClient::new(&env, &fee_token_id);

    let contract_id = env.register(QuestarContract, (&admin, &verifier));
    let client = QuestarContractClient::new(&env, &contract_id);

    fee_token.mint(&admin, &(1_000 * XLM));
    client.set_token_config(&fee_token_id, &true, &XLM, &(50 * XLM));

    assert_eq!(
        client.try_fund_pool(&admin, &fee_token_id, &(100 * XLM)),
        Err(Ok(Error::InvariantViolation))
    );
}

#[test]
fn test_payout_math_no_intermediate_overflow_on_large_stakes() {
    let env = setup_env();
    let admin = Address::generate(&env);
    let verifier = Address::generate(&env);
    let player = Address::generate(&env);

    let sac_admin = Address::generate(&env);
    let sac = env.register_stellar_asset_contract_v2(sac_admin);
    let token_addr = sac.address();
    let token_admin = StellarAssetClient::new(&env, &token_addr);

    let contract_id = env.register(QuestarContract, (&admin, &verifier));
    let client = QuestarContractClient::new(&env, &contract_id);

    // max_stake exceeding i128::MAX / 2 must be rejected at configuration time.
    assert_eq!(
        client.try_set_token_config(&token_addr, &true, &1, &(i128::MAX / 2 + 1)),
        Err(Ok(Error::InvalidStakeLimits))
    );

    // A stake > i128::MAX / 15 would have overflowed `stake * 15` previously,
    // yet fits safely within `2 * stake <= i128::MAX`.
    let huge_stake: i128 = (i128::MAX / 10) - ((i128::MAX / 10) % 10);
    client.set_token_config(&token_addr, &true, &1, &huge_stake);

    token_admin.mint(&admin, &(huge_stake * 2));
    token_admin.mint(&player, &(huge_stake * 3));
    client.fund_pool(&admin, &token_addr, &(huge_stake * 2));

    let r_8 = client.stake(&player, &token_addr, &huge_stake);
    assert_eq!(
        commit_and_resolve(&env, &client, r_8, 8),
        huge_stake + (huge_stake / 2)
    );

    let r_7 = client.stake(&player, &token_addr, &huge_stake);
    assert_eq!(
        commit_and_resolve(&env, &client, r_7, 7),
        huge_stake + (huge_stake / 5)
    );

    let r_10 = client.stake(&player, &token_addr, &huge_stake);
    assert_eq!(commit_and_resolve(&env, &client, r_10, 10), huge_stake * 2);
}

#[test]
#[should_panic]
fn test_verifier_rotation_rejects_old_verifier() {
    let env = Env::default();
    env.ledger().with_mut(|li| {
        li.timestamp = 1_700_000_000;
        li.max_entry_ttl = 3_110_400;
    });

    let admin = Address::generate(&env);
    let old_verifier = Address::generate(&env);
    let new_verifier = Address::generate(&env);
    let player = Address::generate(&env);

    let sac_admin = Address::generate(&env);
    let sac = env.register_stellar_asset_contract_v2(sac_admin);
    let token_addr = sac.address();
    let token_admin = StellarAssetClient::new(&env, &token_addr);

    let contract_id = env.register(QuestarContract, (&admin, &old_verifier));
    let client = QuestarContractClient::new(&env, &contract_id);

    env.mock_all_auths();
    token_admin.mint(&admin, &(200 * XLM));
    token_admin.mint(&player, &(100 * XLM));
    client.set_token_config(&token_addr, &true, &XLM, &(50 * XLM));
    client.fund_pool(&admin, &token_addr, &(100 * XLM));

    client.set_verifier(&new_verifier);
    assert_eq!(client.get_config().verifier, new_verifier);

    let r1 = client.stake(&player, &token_addr, &(10 * XLM));
    client.commit_round(&r1, &sample_commitment(&env, r1));

    // Old verifier must no longer be authorized to resolve.
    env.set_auths(&[]);
    client
        .mock_auths(&[MockAuth {
            address: &old_verifier,
            invoke: &MockAuthInvoke {
                contract: &contract_id,
                fn_name: "resolve",
                args: (r1, 10u32).into_val(&env),
                sub_invokes: &[],
            },
        }])
        .resolve(&r1, &10);
}

#[test]
#[should_panic]
fn test_auth_non_player_cannot_withdraw() {
    let env = Env::default();
    env.ledger().with_mut(|li| {
        li.timestamp = 1_700_000_000;
        li.max_entry_ttl = 3_110_400;
    });

    let admin = Address::generate(&env);
    let verifier = Address::generate(&env);
    let player = Address::generate(&env);
    let attacker = Address::generate(&env);
    let sac_admin = Address::generate(&env);
    let sac = env.register_stellar_asset_contract_v2(sac_admin);
    let token_addr = sac.address();
    let token_admin = StellarAssetClient::new(&env, &token_addr);

    let contract_id = env.register(QuestarContract, (&admin, &verifier));
    let client = QuestarContractClient::new(&env, &contract_id);

    env.mock_all_auths();
    token_admin.mint(&admin, &(200 * XLM));
    token_admin.mint(&player, &(100 * XLM));
    client.set_token_config(&token_addr, &true, &XLM, &(50 * XLM));
    client.fund_pool(&admin, &token_addr, &(100 * XLM));
    let r1 = client.stake(&player, &token_addr, &(10 * XLM));
    commit_and_resolve(&env, &client, r1, 10);

    env.set_auths(&[]);
    client
        .mock_auths(&[MockAuth {
            address: &attacker,
            invoke: &MockAuthInvoke {
                contract: &contract_id,
                fn_name: "withdraw",
                args: (player.clone(), token_addr.clone()).into_val(&env),
                sub_invokes: &[],
            },
        }])
        .withdraw(&player, &token_addr);
}

#[test]
fn test_randomized_trace_preserves_solvency_invariant() {
    let env = setup_env();
    let f = setup(&env, XLM, 20 * XLM, 100 * XLM);
    let players = [f.player1.clone(), f.player2.clone(), f.player3.clone()];

    let mut seed: u64 = 0x5EED_CAFE_1234_5678;
    let mut next_rand = || {
        seed = seed
            .wrapping_mul(6364136223846793005)
            .wrapping_add(1442695040888963407);
        seed
    };

    let mut open_rounds: [u64; 32] = [0; 32];
    let mut open_len: usize = 0;

    for _step in 0..80 {
        let action = next_rand() % 7;
        let player = &players[(next_rand() as usize) % players.len()];

        match action {
            // Stake
            0 | 1 => {
                let amount = ((next_rand() % 15) as i128 + 1) * XLM;
                if let Ok(Ok(round_id)) = f.client.try_stake(player, &f.token_addr, &amount) {
                    if open_len < open_rounds.len() {
                        open_rounds[open_len] = round_id;
                        open_len += 1;
                    }
                }
            }
            // Commit an open round
            2 => {
                if open_len > 0 {
                    let idx = (next_rand() as usize) % open_len;
                    let round_id = open_rounds[idx];
                    let _ = f
                        .client
                        .try_commit_round(&round_id, &sample_commitment(&env, round_id));
                }
            }
            // Resolve an open round (may fail if uncommitted or expired)
            3 => {
                if open_len > 0 {
                    let idx = (next_rand() as usize) % open_len;
                    let round_id = open_rounds[idx];
                    let score = (next_rand() % 11) as u32;
                    if f.client.try_resolve(&round_id, &score).is_ok() {
                        open_rounds[idx] = open_rounds[open_len - 1];
                        open_len -= 1;
                    }
                }
            }
            // Advance clock and attempt timeout claim
            4 => {
                let dt = (next_rand() % 4_000) + 1_000;
                env.ledger().with_mut(|li| li.timestamp += dt);
                if open_len > 0 {
                    let idx = (next_rand() as usize) % open_len;
                    let round_id = open_rounds[idx];
                    if f.client.try_claim_timeout(&round_id).is_ok() {
                        open_rounds[idx] = open_rounds[open_len - 1];
                        open_len -= 1;
                    }
                }
            }
            // Withdraw owed
            5 => {
                let _ = f.client.try_withdraw(player, &f.token_addr);
            }
            // Random donation or pool top-up
            _ => {
                let amt = ((next_rand() % 5) as i128 + 1) * XLM;
                if next_rand() % 2 == 0 {
                    f.token_admin.mint(&f.contract_id, &amt);
                } else {
                    let _ = f.client.try_fund_pool(&f.admin, &f.token_addr, &amt);
                }
            }
        }

        assert_solvency_invariant(&f);
    }
}
