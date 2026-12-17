import { describe, expect, it } from 'vitest';
import {
  TIMEOUT_SECONDS,
  buildCanonicalCommitmentJson,
  computePayoutStroops,
  computeTotalWonStroops,
  formatXlm,
  getMultiplierLabel,
  getTimeoutState,
  mapContractError,
  parseXlmToStroops,
  sha256Hex,
  validateStakeAmount,
  verifyRevealCommitment,
  type PublicQuestion,
  type RevealData,
} from './questarContract';

function makeSampleQuestions(): PublicQuestion[] {
  return Array.from({ length: 10 }, (_, idx) => ({
    id: `q-${idx + 1}`,
    prompt: `Sample question ${idx + 1}?`,
    options: ['A', 'B', 'C', 'D'],
  }));
}

describe('questarContract client logic', () => {
  it('formats and parses XLM stroops accurately', () => {
    expect(formatXlm(10_000_000n)).toBe('1');
    expect(formatXlm(25_000_000n)).toBe('2.5');
    expect(formatXlm('12340000', 4)).toBe('1.234');
    expect(formatXlm(0n)).toBe('0');

    expect(parseXlmToStroops('2')).toBe(20_000_000n);
    expect(parseXlmToStroops('1.25')).toBe(12_500_000n);
    expect(parseXlmToStroops('0')).toBeNull();
    expect(parseXlmToStroops('-5')).toBeNull();
    expect(parseXlmToStroops('abc')).toBeNull();
    expect(parseXlmToStroops('1.12345678')).toBeNull(); // > 7 decimals
  });

  it('computes payout tiers matching the Soroban contract integer math', () => {
    const stake = 20_000_000n; // 2 XLM
    expect(computePayoutStroops(stake, 10)).toBe(40_000_000n);
    expect(computePayoutStroops(stake, 9)).toBe(30_000_000n);
    expect(computePayoutStroops(stake, 8)).toBe(30_000_000n);
    expect(computePayoutStroops(stake, 7)).toBe(24_000_000n);
    expect(computePayoutStroops(stake, 6)).toBe(0n);
    expect(computePayoutStroops(stake, 0)).toBe(0n);

    expect(getMultiplierLabel(10)).toBe('2.0x');
    expect(getMultiplierLabel(8)).toBe('1.5x');
    expect(getMultiplierLabel(7)).toBe('1.2x');
    expect(getMultiplierLabel(5)).toBe('0.0x');
  });

  it('verifies browser SHA-256 commitment against on-chain get_commitment and detects tampering', async () => {
    const questions = makeSampleQuestions();
    const answers = [0, 1, 2, 3, 0, 1, 2, 3, 0, 1];
    const salt = 'ef'.repeat(32);
    const canonicalJson = buildCanonicalCommitmentJson({
      roundId: '7',
      questions,
      answers,
      salt,
    });
    const hash = await sha256Hex(canonicalJson);

    const validReveal: RevealData = {
      roundId: '7',
      questions,
      answers,
      salt,
      canonicalJson,
      commitmentHash: hash,
    };

    const ok = await verifyRevealCommitment(validReveal, hash);
    expect(ok.verified).toBe(true);
    expect(ok.canonicalMatchesFields).toBe(true);
    expect(ok.computedHash).toBe(hash);
    expect(ok.onChainHash).toBe(hash);

    // Mismatch against on-chain commitment must fail verification.
    const wrongOnChain = await verifyRevealCommitment(validReveal, '00'.repeat(32));
    expect(wrongOnChain.verified).toBe(false);
    expect(wrongOnChain.reason).toMatch(/does NOT match/i);

    // Tampered answer field (not matching canonicalJson) must fail verification.
    const tamperedAnswers: RevealData = {
      ...validReveal,
      answers: [3, 1, 2, 3, 0, 1, 2, 3, 0, 1],
    };
    const badFields = await verifyRevealCommitment(tamperedAnswers, hash);
    expect(badFields.verified).toBe(false);
    expect(badFields.canonicalMatchesFields).toBe(false);

    // Missing on-chain commitment must fail verification.
    const missingOnChain = await verifyRevealCommitment(validReveal, null);
    expect(missingOnChain.verified).toBe(false);
  });

  it('tracks the 7,200-second timeout refund countdown and eligibility boundary accurately', () => {
    const createdAt = 1_700_000_000;

    const mid = getTimeoutState({ status: 'Open', createdAt }, createdAt + 3600);
    expect(mid.eligible).toBe(false);
    expect(mid.remainingSeconds).toBe(3600);
    expect(mid.label).toContain('1h');

    const exact = getTimeoutState({ status: 'Open', createdAt }, createdAt + TIMEOUT_SECONDS);
    expect(exact.eligible).toBe(true);
    expect(exact.remainingSeconds).toBe(0);

    const resolved = getTimeoutState({ status: 'Resolved', createdAt }, createdAt + TIMEOUT_SECONDS + 100);
    expect(resolved.eligible).toBe(false);
  });

  it('validates stake bounds, 2.0x house pool liquidity, and single active round rule', () => {
    const cfg = { allowed: true, minStake: 10_000_000n, maxStake: 100_000_000n };
    const acct = { pool: 50_000_000n, locked: 0n, owed: 0n };

    expect(validateStakeAmount(20_000_000n, cfg, acct, null)).toBeNull();
    expect(validateStakeAmount(5_000_000n, cfg, acct, null)).toMatch(/Minimum stake/i);
    expect(validateStakeAmount(150_000_000n, cfg, acct, null)).toMatch(/Maximum stake/i);
    expect(validateStakeAmount(60_000_000n, cfg, acct, null)).toMatch(/House pool/i);
    expect(validateStakeAmount(20_000_000n, cfg, acct, '4')).toMatch(/Round #4/i);
    expect(validateStakeAmount(20_000_000n, { ...cfg, allowed: false }, acct, null)).toMatch(/paused/i);
  });

  it('maps Soroban contract error codes and wallet cancellations to clear messages', () => {
    expect(mapContractError(new Error('HostError: Error(Contract, #16)'))).toMatch(/already have an open XLM round/i);
    expect(mapContractError(new Error('HostError: Error(Contract, #12)'))).toMatch(/7,200-second/i);
    expect(mapContractError(new Error('HostError: Error(Contract, #18)'))).toMatch(/commitment/i);
    expect(mapContractError(new Error('User declined access'))).toMatch(/cancelled/i);
  });

  it('computes Total Won across no rounds, lost rounds, won rounds, and full-history aggregates', () => {
    // No rounds
    expect(computeTotalWonStroops([], '0')).toBe(0n);
    expect(formatXlm(computeTotalWonStroops([], null))).toBe('0');

    // Lost resolved round (payout 0)
    expect(
      computeTotalWonStroops([{ status: 'resolved', payoutStroops: '0' }], '0'),
    ).toBe(0n);

    // Won resolved round (3 XLM), even if statsTotalWonStroops is stale/0 or already withdrawn
    expect(
      computeTotalWonStroops(
        [
          { status: 'resolved', payoutStroops: '30000000' },
          { status: 'resolved', payoutStroops: '0' },
          { status: 'resolving', payoutStroops: '40000000' },
        ],
        '0',
      ),
    ).toBe(30_000_000n);
    expect(
      formatXlm(
        computeTotalWonStroops([{ status: 'resolved', payoutStroops: '30000000' }], '30000000'),
      ),
    ).toBe('3');

    // Multiple wins + full server aggregate larger than the 50-round page window
    expect(
      computeTotalWonStroops(
        [
          { status: 'resolved', payoutStroops: '30000000' },
          { status: 'resolved', payoutStroops: '24000000' },
        ],
        '90000000',
      ),
    ).toBe(90_000_000n);
  });
});
