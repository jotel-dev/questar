import { createHash } from 'node:crypto';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Keypair } from '@stellar/stellar-sdk';
import { afterEach, describe, expect, it } from 'vitest';
import { buildApp, type QuestarAppContext } from '../src/app.js';
import { signSep53Message } from '../src/auth.js';
import { CONTRACT_TIMEOUT_SECONDS, DEFAULT_XLM_SAC_ID } from '../src/config.js';
import { createDatabase } from '../src/db.js';
import {
  buildCanonicalCommitmentJson,
  computeCommitmentHash,
  loadQuestionBank,
  type PublicQuestion,
} from '../src/questions.js';
import { InMemoryChainClient, TestClock, authenticatePlayer } from './helpers.js';

const TEST_HMAC_SECRET = '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';

describe('Questar API (Phase 4)', () => {
  const openContexts: QuestarAppContext[] = [];

  async function setup(
    overrides: {
      submissionWindowSeconds?: number;
      questionsPath?: string | null;
      questionsJsonBase64?: string | null;
      nodeEnv?: string;
      useSampleOnly?: boolean;
    } = {},
  ) {
    const clock = new TestClock();
    const chain = new InMemoryChainClient(clock);
    const db = await createDatabase({ databaseUrl: null, pgliteDataDir: ':memory:' });
    const ctx = await buildApp({
      config: {
        nodeEnv: overrides.nodeEnv ?? 'test',
        pgliteDataDir: ':memory:',
        databaseUrl: null,
        sessionHmacSecret: TEST_HMAC_SECRET,
        submissionWindowSeconds: overrides.submissionWindowSeconds ?? 300,
        settlementBufferSeconds: 600,
        questionsPath: overrides.questionsPath ?? null,
        questionsJsonBase64: overrides.questionsJsonBase64 ?? null,
        rateLimitMax: 1000,
      },
      db,
      chainClient: chain,
      questionBank: overrides.useSampleOnly
        ? loadQuestionBank({ defaultPrivatePath: null })
        : undefined,
      clock: clock.now,
      startSweeper: false,
    });
    openContexts.push(ctx);
    return { ctx, clock, chain, db };
  }

  afterEach(async () => {
    while (openContexts.length > 0) {
      const ctx = openContexts.pop()!;
      await ctx.close();
      await ctx.db.close().catch(() => {});
    }
  });

  // ---------------------------------------------------------------------------
  // 1. Sample bank, private QUESTIONS_PATH & QUESTIONS_JSON_BASE64, prod guard & v1 hash
  // ---------------------------------------------------------------------------
  it('loads sample bank locally, supports QUESTIONS_PATH and QUESTIONS_JSON_BASE64, refuses sample in production, and matches v1 hash format', async () => {
    const sample = loadQuestionBank({ defaultPrivatePath: null, nodeEnv: 'development' });
    expect(sample.source).toBe('sample');
    expect(sample.questions.length).toBe(40);

    // Production MUST refuse to start if only the sample bank is available.
    expect(() =>
      loadQuestionBank({
        nodeEnv: 'production',
        questionsPath: null,
        questionsJsonBase64: null,
        defaultPrivatePath: null,
      }),
    ).toThrow(/Refusing to start in production/i);

    // Production MUST also refuse if QUESTIONS_PATH explicitly points at the committed sample file.
    expect(() =>
      loadQuestionBank({
        nodeEnv: 'production',
        questionsPath: sample.filePath,
        defaultPrivatePath: null,
      }),
    ).toThrow(/Refusing to start in production/i);

    // buildApp in production must reject when only sample bank is configured.
    const prodDb = await createDatabase({ databaseUrl: null, pgliteDataDir: ':memory:' });
    try {
      await expect(
        buildApp({
          config: {
            nodeEnv: 'production',
            sessionHmacSecret: TEST_HMAC_SECRET,
            questionsPath: sample.filePath,
            questionsJsonBase64: null,
          },
          db: prodDb,
          chainClient: new InMemoryChainClient(new TestClock()),
          startSweeper: false,
        }),
      ).rejects.toThrow(/Refusing to start in production/i);
    } finally {
      await prodDb.close();
    }

    // Verify private bank via QUESTIONS_PATH (e.g. Render Secret File) works in production.
    const tmpDir = mkdtempSync(join(tmpdir(), 'questar-qbank-'));
    try {
      const privateFile = join(tmpDir, 'private-questions.json');
      const bankJson = JSON.stringify({ version: 1, questions: sample.questions });
      writeFileSync(privateFile, bankJson, 'utf8');

      const loadedPrivate = loadQuestionBank({
        nodeEnv: 'production',
        questionsPath: privateFile,
        defaultPrivatePath: null,
      });
      expect(loadedPrivate.source).toBe('private');
      expect(loadedPrivate.questions.length).toBe(40);

      // Verify private bank via QUESTIONS_JSON_BASE64 works in production with no file on disk.
      const encoded = Buffer.from(bankJson, 'utf8').toString('base64');
      const loadedBase64 = loadQuestionBank({
        nodeEnv: 'production',
        questionsPath: null,
        questionsJsonBase64: encoded,
        defaultPrivatePath: null,
      });
      expect(loadedBase64.source).toBe('private');
      expect(loadedBase64.filePath).toBe('env:QUESTIONS_JSON_BASE64');
      expect(loadedBase64.questions.length).toBe(40);

      // Invalid base64/JSON in QUESTIONS_JSON_BASE64 must throw cleanly.
      expect(() =>
        loadQuestionBank({
          nodeEnv: 'production',
          questionsJsonBase64: Buffer.from('not-json', 'utf8').toString('base64'),
          defaultPrivatePath: null,
        }),
      ).toThrow(/valid JSON/i);

      // buildApp succeeds in production when QUESTIONS_JSON_BASE64 is provided.
      const { ctx: prodCtx } = await setup({
        nodeEnv: 'production',
        questionsJsonBase64: encoded,
      });
      const prodHealth = await prodCtx.app.inject({ method: 'GET', url: '/health' });
      expect(prodHealth.statusCode).toBe(200);
      expect(prodHealth.json().questionBankSource).toBe('private');
    } finally {
      rmSync(tmpDir, { recursive: true, force: true });
    }

    // Verify exact v1 canonical JSON key order & SHA-256 hash.
    const sampleTen: PublicQuestion[] = sample.questions.slice(0, 10).map((q) => ({
      id: q.id,
      prompt: q.prompt,
      options: q.options,
    }));
    const answers = sample.questions.slice(0, 10).map((q) => q.answerIndex);
    const salt = 'ab'.repeat(32);
    const canonical = buildCanonicalCommitmentJson({
      roundId: '42',
      questions: sampleTen,
      answers,
      saltHex: salt,
    });
    expect(canonical.startsWith('{"v":1,"round_id":"42","questions":[{"id":')).toBe(true);
    expect(canonical.endsWith(`,"salt":"${salt}"}`)).toBe(true);
    const expectedHash = createHash('sha256').update(canonical, 'utf8').digest('hex');
    expect(computeCommitmentHash(canonical)).toBe(expectedHash);

    const { ctx } = await setup({ useSampleOnly: true });
    const health = await ctx.app.inject({ method: 'GET', url: '/health' });
    expect(health.statusCode).toBe(200);
    expect(health.json()).toMatchObject({
      ok: true,
      asset: 'XLM',
      db: 'pglite',
      questionBankSource: 'sample',
    });
  });

  // ---------------------------------------------------------------------------
  // 2. SEP-53 auth, single-use nonces, and 15-minute HMAC sessions
  // ---------------------------------------------------------------------------
  it('enforces SEP-53 signing, single-use nonces, and 15-minute HMAC session expiry', async () => {
    const { ctx, clock } = await setup();
    const player = Keypair.random();
    const attacker = Keypair.random();

    const chRes = await ctx.app.inject({
      method: 'GET',
      url: `/api/challenge?address=${player.publicKey()}`,
    });
    expect(chRes.statusCode).toBe(200);
    const ch = chRes.json() as { nonce: string; message: string };

    // Wrong signer must be rejected (401).
    const badSig = signSep53Message(attacker, ch.message);
    const badRes = await ctx.app.inject({
      method: 'POST',
      url: '/api/session',
      payload: { address: player.publicKey(), nonce: ch.nonce, signature: badSig },
    });
    expect(badRes.statusCode).toBe(401);

    // Valid SEP-53 signature succeeds.
    const goodSig = signSep53Message(player, ch.message);
    const okRes = await ctx.app.inject({
      method: 'POST',
      url: '/api/session',
      payload: { address: player.publicKey(), nonce: ch.nonce, signature: goodSig },
    });
    expect(okRes.statusCode).toBe(200);
    const session = okRes.json() as { token: string; expiresAt: number };
    expect(session.expiresAt - clock.now()).toBe(900);

    // Replaying the same nonce must fail (401).
    const replayRes = await ctx.app.inject({
      method: 'POST',
      url: '/api/session',
      payload: { address: player.publicKey(), nonce: ch.nonce, signature: goodSig },
    });
    expect(replayRes.statusCode).toBe(401);

    // Tampered token must be rejected.
    const tamperedRes = await ctx.app.inject({
      method: 'POST',
      url: '/api/round-questions',
      headers: { authorization: `Bearer ${session.token}x` },
      payload: { roundId: 1, category: 'Mathematics' },
    });
    expect(tamperedRes.statusCode).toBe(401);

    // Token expires after 15 minutes (900 seconds).
    clock.advance(901);
    const expiredRes = await ctx.app.inject({
      method: 'POST',
      url: '/api/round-questions',
      headers: { authorization: `Bearer ${session.token}` },
      payload: { roundId: 1, category: 'Mathematics' },
    });
    expect(expiredRes.statusCode).toBe(401);
  });

  // ---------------------------------------------------------------------------
  // 3. On-chain checks before serving questions & XLM-only enforcement
  // ---------------------------------------------------------------------------
  it('checks on-chain ownership, open status, XLM-only asset, and timeout window before serving', async () => {
    const { ctx, clock, chain } = await setup();
    const playerA = Keypair.random();
    const playerB = Keypair.random();
    const sessA = await authenticatePlayer(ctx.app, playerA);

    // Missing on-chain round -> 404.
    const missing = await ctx.app.inject({
      method: 'POST',
      url: '/api/round-questions',
      headers: { authorization: `Bearer ${sessA.token}` },
      payload: { roundId: 999, category: 'Mathematics' },
    });
    expect(missing.statusCode).toBe(404);

    // Round owned by another player -> 403.
    const roundB = chain.stakeRound({ player: playerB.publicKey() });
    const wrongOwner = await ctx.app.inject({
      method: 'POST',
      url: '/api/round-questions',
      headers: { authorization: `Bearer ${sessA.token}` },
      payload: { roundId: roundB.id, category: 'Mathematics' },
    });
    expect(wrongOwner.statusCode).toBe(403);

    // Non-XLM token round -> 400 (XLM-only enforcement).
    const nonXlmRound = chain.stakeRound({
      player: playerA.publicKey(),
      token: 'CAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAABSC4',
    });
    const badAsset = await ctx.app.inject({
      method: 'POST',
      url: '/api/round-questions',
      headers: { authorization: `Bearer ${sessA.token}` },
      payload: { roundId: nonXlmRound.id, category: 'Mathematics' },
    });
    expect(badAsset.statusCode).toBe(400);

    // Closed round -> 409.
    const closedRound = chain.stakeRound({ player: playerA.publicKey() });
    await chain.commitRound(closedRound.id, '11'.repeat(32));
    await chain.resolveRound(closedRound.id, 8);
    const closedRes = await ctx.app.inject({
      method: 'POST',
      url: '/api/round-questions',
      headers: { authorization: `Bearer ${sessA.token}` },
      payload: { roundId: closedRound.id, category: 'Mathematics' },
    });
    expect(closedRes.statusCode).toBe(409);

    // Round too close to the 7,200s on-chain timeout -> 409.
    const staleRound = chain.stakeRound({
      player: playerA.publicKey(),
      createdAt: clock.now() - (CONTRACT_TIMEOUT_SECONDS - 300),
    });
    const tooLateRes = await ctx.app.inject({
      method: 'POST',
      url: '/api/round-questions',
      headers: { authorization: `Bearer ${sessA.token}` },
      payload: { roundId: staleRound.id, category: 'Mathematics' },
    });
    expect(tooLateRes.statusCode).toBe(409);
  });

  // ---------------------------------------------------------------------------
  // 4. Commit-before-serve & repeat requests return identical questions
  // ---------------------------------------------------------------------------
  it('commits on-chain before serving, refuses to serve if commit fails, and returns identical questions on retry/repeat', async () => {
    const { ctx, chain } = await setup();
    const player = Keypair.random();
    const session = await authenticatePlayer(ctx.app, player);
    const round = chain.stakeRound({ player: player.publicKey() });

    // If commit_round fails without landing, API must NOT serve questions.
    chain.failNextCommitWithoutLanding = true;
    const failedRes = await ctx.app.inject({
      method: 'POST',
      url: '/api/round-questions',
      headers: { authorization: `Bearer ${session.token}` },
      payload: { roundId: round.id, category: 'Geography' },
    });
    expect(failedRes.statusCode).toBe(503);
    expect(failedRes.json().questions).toBeUndefined();
    expect(await chain.getCommitment(round.id)).toBeNull();

    // Retry succeeds: commits hash on-chain first, waits for confirmation, then serves 10 sanitized questions.
    const servedRes = await ctx.app.inject({
      method: 'POST',
      url: '/api/round-questions',
      headers: { authorization: `Bearer ${session.token}` },
      payload: { roundId: round.id, category: 'Geography' },
    });
    expect(servedRes.statusCode).toBe(200);
    const served = servedRes.json() as {
      roundId: string;
      commitmentHash: string;
      commitTxHash: string;
      submissionDeadline: number;
      questions: PublicQuestion[];
      reused: boolean;
    };

    expect(served.questions).toHaveLength(10);
    expect(served.reused).toBe(false);
    expect(await chain.getCommitment(round.id)).toBe(served.commitmentHash);
    // Answers and salt must NEVER appear in the served payload.
    expect(JSON.stringify(served)).not.toContain('answerIndex');
    expect(JSON.stringify(served)).not.toContain('"salt"');

    const commitsAfterServe = chain.commitCallCount;

    // Repeat request for the same round returns the exact same 10 questions without another commit.
    const repeatRes = await ctx.app.inject({
      method: 'POST',
      url: '/api/round-questions',
      headers: { authorization: `Bearer ${session.token}` },
      payload: { roundId: round.id, category: 'Mathematics' }, // even if category differs!
    });
    expect(repeatRes.statusCode).toBe(200);
    const repeated = repeatRes.json() as typeof served;
    expect(repeated.reused).toBe(true);
    expect(repeated.questions).toEqual(served.questions);
    expect(repeated.commitmentHash).toBe(served.commitmentHash);
    expect(chain.commitCallCount).toBe(commitsAfterServe);
  });

  // ---------------------------------------------------------------------------
  // 5. Score once + reveal ONLY after resolve is confirmed on-chain
  // ---------------------------------------------------------------------------
  it('scores a round at most once and reveals questions, answers, and salt ONLY after resolve confirms on-chain', async () => {
    const { ctx, clock, chain } = await setup();
    const player = Keypair.random();
    const session = await authenticatePlayer(ctx.app, player);
    const round = chain.stakeRound({ player: player.publicKey(), stake: 20_000_000n });

    const qRes = await ctx.app.inject({
      method: 'POST',
      url: '/api/round-questions',
      headers: { authorization: `Bearer ${session.token}` },
      payload: { roundId: round.id, category: 'History' },
    });
    const served = qRes.json() as { questions: PublicQuestion[]; commitmentHash: string };

    // Reveal endpoint must refuse while round is still open / unresolved.
    const preReveal = await ctx.app.inject({
      method: 'GET',
      url: `/api/rounds/${round.id}/reveal`,
    });
    expect(preReveal.statusCode).toBe(409);

    // Look up correct answers from the sample bank solely to build a 10/10 submission in this test.
    const bank = ctx.questionBank.questions;
    const perfectAnswers = served.questions.map(
      (q) => bank.find((b) => b.id === q.id)!.answerIndex,
    );

    // Make the initial resolve attempt fail transiently so settlement remains pending!
    chain.failNextResolveCount = 1;
    const verifyRes = await ctx.app.inject({
      method: 'POST',
      url: '/api/verify-round',
      headers: { authorization: `Bearer ${session.token}` },
      payload: { roundId: round.id, answers: perfectAnswers },
    });
    expect(verifyRes.statusCode).toBe(200);
    const pendingBody = verifyRes.json() as {
      score: number;
      payoutStroops: string;
      settlementStatus: string;
      reveal: unknown;
    };
    expect(pendingBody.score).toBe(10);
    expect(pendingBody.payoutStroops).toBe('40000000'); // 2.0x of 2 XLM
    expect(pendingBody.settlementStatus).toBe('pending');
    expect(pendingBody.reveal).toBeNull(); // MUST NOT reveal before on-chain resolve confirms!

    // Double scoring must be rejected (409).
    const secondVerify = await ctx.app.inject({
      method: 'POST',
      url: '/api/verify-round',
      headers: { authorization: `Bearer ${session.token}` },
      payload: { roundId: round.id, answers: perfectAnswers },
    });
    expect(secondVerify.statusCode).toBe(409);

    // While pending, status, profile, and reveal endpoints MUST NOT leak answers or salt.
    const pendingStatus = await ctx.app.inject({
      method: 'GET',
      url: `/api/round-status/${round.id}`,
      headers: { authorization: `Bearer ${session.token}` },
    });
    expect(pendingStatus.statusCode).toBe(200);
    expect(pendingStatus.json().reveal).toBeNull();

    const pendingReveal = await ctx.app.inject({
      method: 'GET',
      url: `/api/rounds/${round.id}/reveal`,
    });
    expect(pendingReveal.statusCode).toBe(409);

    const pendingProfile = await ctx.app.inject({
      method: 'GET',
      url: `/api/profile/${player.publicKey()}`,
    });
    expect(pendingProfile.json().rounds[0].reveal).toBeNull();

    // Advance past backoff and run sweeper -> resolve confirms on-chain!
    clock.advance(10);
    const sweep = await ctx.settlement.runSweepOnce();
    expect(sweep.processedJobs[0]?.status).toBe('confirmed');

    // Now reveal IS unlocked and independently verifies against the on-chain commitment!
    const revealRes = await ctx.app.inject({
      method: 'GET',
      url: `/api/rounds/${round.id}/reveal`,
    });
    expect(revealRes.statusCode).toBe(200);
    const reveal = revealRes.json() as {
      roundId: string;
      questions: PublicQuestion[];
      answers: number[];
      salt: string;
      canonicalJson: string;
      commitmentHash: string;
    };
    expect(reveal.roundId).toBe(round.id);
    expect(reveal.questions).toEqual(served.questions);
    expect(reveal.answers).toEqual(perfectAnswers);
    expect(reveal.salt).toMatch(/^[0-9a-f]{64}$/);
    const recomputedHash = createHash('sha256').update(reveal.canonicalJson, 'utf8').digest('hex');
    expect(recomputedHash).toBe(served.commitmentHash);
    expect(recomputedHash).toBe(await chain.getCommitment(round.id));
    expect(await chain.getOwed(player.publicKey(), DEFAULT_XLM_SAC_ID)).toBe(40_000_000n);
  });

  // ---------------------------------------------------------------------------
  // 6. Unsubmitted served rounds resolve as 0 by sweeper; unserved rounds keep claim_timeout
  // ---------------------------------------------------------------------------
  it('sweeps unsubmitted served rounds to score 0 with retries, while leaving unserved rounds untouched for claim_timeout', async () => {
    const { ctx, clock, chain } = await setup({ submissionWindowSeconds: 120 });
    const playerA = Keypair.random();
    const playerB = Keypair.random();
    const sessA = await authenticatePlayer(ctx.app, playerA);

    // Player A stakes and receives questions, then abandons the round without submitting.
    const servedRound = chain.stakeRound({ player: playerA.publicKey(), stake: 10_000_000n });
    const qRes = await ctx.app.inject({
      method: 'POST',
      url: '/api/round-questions',
      headers: { authorization: `Bearer ${sessA.token}` },
      payload: { roundId: servedRound.id, category: 'Mathematics' },
    });
    expect(qRes.statusCode).toBe(200);

    // Player B stakes on-chain but NEVER requests questions (unserved round).
    const unservedRound = chain.stakeRound({ player: playerB.publicKey(), stake: 10_000_000n });

    // Advance past the 120-second submission deadline.
    clock.advance(125);

    // Late submission from Player A must be rejected (409).
    const lateSubmit = await ctx.app.inject({
      method: 'POST',
      url: '/api/verify-round',
      headers: { authorization: `Bearer ${sessA.token}` },
      payload: { roundId: servedRound.id, answers: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
    });
    expect(lateSubmit.statusCode).toBe(409);

    // Inject 1 transient RPC error so the sweeper must retry until confirmed.
    chain.failNextResolveCount = 1;
    const firstSweep = await ctx.settlement.runSweepOnce();
    expect(firstSweep.expiredServedCount).toBe(1);
    expect(firstSweep.processedJobs[0]?.status).toBe('pending');
    expect((await chain.getRound(servedRound.id))?.status).toBe('Open');

    // Retry after backoff -> confirms resolve(roundId, 0) on-chain!
    clock.advance(10);
    const secondSweep = await ctx.settlement.runSweepOnce();
    expect(secondSweep.processedJobs[0]?.status).toBe('confirmed');

    const resolvedOnChain = await chain.getRound(servedRound.id);
    expect(resolvedOnChain?.status).toBe('Resolved');
    expect(resolvedOnChain?.score).toBe(0);
    expect(resolvedOnChain?.payout).toBe(0n);

    // Player B's unserved round MUST still be Open and untouched by the sweeper.
    expect((await chain.getRound(unservedRound.id))?.status).toBe('Open');

    // Once 7,200 seconds elapse, Player B can reclaim 100% of their stake directly on-chain.
    clock.advance(CONTRACT_TIMEOUT_SECONDS);
    const refund = chain.claimTimeout(unservedRound.id, playerB.publicKey());
    expect(refund).toBe(10_000_000n);
    expect((await chain.getRound(unservedRound.id))?.status).toBe('TimedOut');
  });

  // ---------------------------------------------------------------------------
  // 7. Crash / restart & timed-out transaction safety for commit_round AND resolve
  // ---------------------------------------------------------------------------
  it('recovers safely after a timed-out commit_round or resolve tx and simulated process restart without duplicate txs', async () => {
    const clock = new TestClock();
    const chain = new InMemoryChainClient(clock);
    const db = await createDatabase({ databaseUrl: null, pgliteDataDir: ':memory:' });

    const makeApp = () =>
      buildApp({
        config: {
          pgliteDataDir: ':memory:',
          databaseUrl: null,
          sessionHmacSecret: TEST_HMAC_SECRET,
          submissionWindowSeconds: 300,
          settlementBufferSeconds: 600,
          rateLimitMax: 1000,
        },
        db,
        chainClient: chain,
        clock: clock.now,
        startSweeper: false,
      });

    const ctx1 = await makeApp();
    openContexts.push(ctx1);

    const player = Keypair.random();
    const session = await authenticatePlayer(ctx1.app, player);
    const round = chain.stakeRound({ player: player.publicKey(), stake: 10_000_000n });

    // --- Part A: Timed-out commit_round that ACTUALLY landed on-chain ---
    chain.failNextCommitAfterLanding = true;
    chain.hidePostErrCommitRecheckOnTimeout = true;

    const timedOutCommitRes = await ctx1.app.inject({
      method: 'POST',
      url: '/api/round-questions',
      headers: { authorization: `Bearer ${session.token}` },
      payload: { roundId: round.id, category: 'General Knowledge' },
    });
    expect(timedOutCommitRes.statusCode).toBe(503);
    expect(chain.commitCallCount).toBe(1);
    expect(await chain.getCommitment(round.id)).toMatch(/^[0-9a-f]{64}$/);

    // Simulate process restart: close Fastify app #1 and start fresh app #2 on the same DB!
    await ctx1.app.close();
    openContexts.pop();

    const ctx2 = await makeApp();
    openContexts.push(ctx2);

    // Retry POST /api/round-questions on restarted server:
    // Must detect existing on-chain commitment, serve the stored questions, and send ZERO duplicate commit_round txs!
    const recoveredCommitRes = await ctx2.app.inject({
      method: 'POST',
      url: '/api/round-questions',
      headers: { authorization: `Bearer ${session.token}` },
      payload: { roundId: round.id, category: 'General Knowledge' },
    });
    expect(recoveredCommitRes.statusCode).toBe(200);
    expect(chain.commitCallCount).toBe(1); // NO duplicate on-chain commit!
    const served = recoveredCommitRes.json() as {
      questions: PublicQuestion[];
      commitmentHash: string;
    };
    expect(served.questions).toHaveLength(10);
    expect(served.commitmentHash).toBe(await chain.getCommitment(round.id));

    // --- Part B: Timed-out resolve that ACTUALLY landed on-chain + crash mid-job ---
    const bank = ctx2.questionBank.questions;
    const answers = served.questions.map((q) => bank.find((b) => b.id === q.id)!.answerIndex);

    chain.failNextResolveAfterLanding = true;
    chain.hidePostErrResolveRecheckOnTimeout = true;

    const timedOutVerifyRes = await ctx2.app.inject({
      method: 'POST',
      url: '/api/verify-round',
      headers: { authorization: `Bearer ${session.token}` },
      payload: { roundId: round.id, answers },
    });
    expect(timedOutVerifyRes.statusCode).toBe(200);
    expect(timedOutVerifyRes.json().settlementStatus).toBe('pending');
    expect(timedOutVerifyRes.json().reveal).toBeNull();
    expect(chain.resolveCallCount).toBe(1);
    expect((await chain.getRound(round.id))?.status).toBe('Resolved');

    // Simulate an abrupt crash that left the settlement job stuck in `in_progress`.
    await db.query(`UPDATE settlement_jobs SET status = 'in_progress' WHERE round_id = $1`, [
      round.id,
    ]);
    await ctx2.app.close();
    openContexts.pop();

    // Start fresh app #3 on the same DB -> recoverInProgressJobs() + runSweepOnce().
    const ctx3 = await makeApp();
    openContexts.push(ctx3);

    const recoveredJobs = await ctx3.settlement.recoverInProgressJobs();
    expect(recoveredJobs).toBe(1);

    const sweep = await ctx3.settlement.runSweepOnce();
    expect(sweep.processedJobs[0]?.status).toBe('confirmed');
    expect(chain.resolveCallCount).toBe(1); // ZERO duplicate resolve calls!

    // Reveal is now unlocked and verifies cleanly!
    const revealRes = await ctx3.app.inject({
      method: 'GET',
      url: `/api/rounds/${round.id}/reveal`,
    });
    expect(revealRes.statusCode).toBe(200);
    const reveal = revealRes.json() as { canonicalJson: string; commitmentHash: string };
    expect(createHash('sha256').update(reveal.canonicalJson, 'utf8').digest('hex')).toBe(
      reveal.commitmentHash,
    );
  });

  // ---------------------------------------------------------------------------
  // 8. Daily Challenge determinism, Leaderboard, and Practice Mode
  // ---------------------------------------------------------------------------
  it('serves identical daily questions to different players, updates daily leaderboard, and supports walletless practice mode', async () => {
    const { ctx, chain } = await setup();
    const player1 = Keypair.random();
    const player2 = Keypair.random();
    const sess1 = await authenticatePlayer(ctx.app, player1);
    const sess2 = await authenticatePlayer(ctx.app, player2);

    const r1 = chain.stakeRound({ player: player1.publicKey(), stake: 10_000_000n });
    const r2 = chain.stakeRound({ player: player2.publicKey(), stake: 10_000_000n });

    const q1 = (
      await ctx.app.inject({
        method: 'POST',
        url: '/api/round-questions',
        headers: { authorization: `Bearer ${sess1.token}` },
        payload: { roundId: r1.id, category: 'daily' },
      })
    ).json() as { questions: PublicQuestion[] };

    const q2 = (
      await ctx.app.inject({
        method: 'POST',
        url: '/api/round-questions',
        headers: { authorization: `Bearer ${sess2.token}` },
        payload: { roundId: r2.id, category: 'daily' },
      })
    ).json() as { questions: PublicQuestion[] };

    expect(q1.questions).toEqual(q2.questions);

    // Player 1 submits 10/10 on daily challenge; verify leaderboard records it.
    const bank = ctx.questionBank.questions;
    const perfect = q1.questions.map((q) => bank.find((b) => b.id === q.id)!.answerIndex);
    const v1 = await ctx.app.inject({
      method: 'POST',
      url: '/api/verify-round',
      headers: { authorization: `Bearer ${sess1.token}` },
      payload: { roundId: r1.id, answers: perfect },
    });
    expect(v1.statusCode).toBe(200);
    expect(v1.json().settlementStatus).toBe('confirmed');

    const dailyLb = await ctx.app.inject({ method: 'GET', url: '/api/leaderboard?mode=daily' });
    expect(dailyLb.statusCode).toBe(200);
    expect(dailyLb.json().entries[0]).toMatchObject({
      rank: 1,
      player: player1.publicKey(),
      score: 10,
    });

    // Practice mode works without auth, hides answers, and scores once.
    const practiceGet = await ctx.app.inject({
      method: 'GET',
      url: '/api/practice-questions?category=Mathematics',
    });
    expect(practiceGet.statusCode).toBe(200);
    const practice = practiceGet.json() as { sessionId: string; questions: PublicQuestion[] };
    expect(practice.questions).toHaveLength(10);
    expect(JSON.stringify(practice)).not.toContain('answerIndex');

    const practiceVerify = await ctx.app.inject({
      method: 'POST',
      url: '/api/verify-practice',
      payload: {
        sessionId: practice.sessionId,
        answers: practice.questions.map((q) => bank.find((b) => b.id === q.id)!.answerIndex),
      },
    });
    expect(practiceVerify.statusCode).toBe(200);
    expect(practiceVerify.json().score).toBe(10);

    const practiceReplay = await ctx.app.inject({
      method: 'POST',
      url: '/api/verify-practice',
      payload: {
        sessionId: practice.sessionId,
        answers: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
      },
    });
    expect(practiceReplay.statusCode).toBe(409);
  });

  // ---------------------------------------------------------------------------
  // 9. Payout tiers & clean expiry when backend is down past 7,200s
  // ---------------------------------------------------------------------------
  it('computes all payout tiers accurately and marks pending settlements expired past 7,200s', async () => {
    const { ctx, clock, chain } = await setup();
    const bank = ctx.questionBank.questions;

    const cases: Array<{ targetScore: number; stake: bigint; expectedPayout: string }> = [
      { targetScore: 10, stake: 10_000_000n, expectedPayout: '20000000' },
      { targetScore: 8, stake: 10_000_000n, expectedPayout: '15000000' },
      { targetScore: 7, stake: 10_000_000n, expectedPayout: '12000000' },
      { targetScore: 6, stake: 10_000_000n, expectedPayout: '0' },
    ];

    for (const tc of cases) {
      const kp = Keypair.random();
      const sess = await authenticatePlayer(ctx.app, kp);
      const r = chain.stakeRound({ player: kp.publicKey(), stake: tc.stake });
      const q = (
        await ctx.app.inject({
          method: 'POST',
          url: '/api/round-questions',
          headers: { authorization: `Bearer ${sess.token}` },
          payload: { roundId: r.id, category: 'Mathematics' },
        })
      ).json() as { questions: PublicQuestion[] };

      const answers = q.questions.map((item, idx) => {
        const correct = bank.find((b) => b.id === item.id)!.answerIndex;
        return idx < tc.targetScore ? correct : (correct + 1) % 4;
      });

      const res = await ctx.app.inject({
        method: 'POST',
        url: '/api/verify-round',
        headers: { authorization: `Bearer ${sess.token}` },
        payload: { roundId: r.id, answers },
      });
      expect(res.statusCode).toBe(200);
      expect(res.json().score).toBe(tc.targetScore);
      expect(res.json().payoutStroops).toBe(tc.expectedPayout);
      expect(res.json().settlementStatus).toBe('confirmed');
    }

    // Pending settlement that crosses the 7,200s contract timeout while backend is down
    // must transition cleanly to `expired`, refuse reveal, and allow on-chain `claim_timeout`.
    const kpExp = Keypair.random();
    const sessExp = await authenticatePlayer(ctx.app, kpExp);
    const expRound = chain.stakeRound({ player: kpExp.publicKey(), stake: 10_000_000n });
    await ctx.app.inject({
      method: 'POST',
      url: '/api/round-questions',
      headers: { authorization: `Bearer ${sessExp.token}` },
      payload: { roundId: expRound.id, category: 'Geography' },
    });

    chain.failNextResolveCount = 1;
    await ctx.app.inject({
      method: 'POST',
      url: '/api/verify-round',
      headers: { authorization: `Bearer ${sessExp.token}` },
      payload: { roundId: expRound.id, answers: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
    });

    clock.advance(CONTRACT_TIMEOUT_SECONDS + 5);
    const sweep = await ctx.settlement.runSweepOnce();
    expect(sweep.processedJobs[0]?.status).toBe('expired');

    const revealAfterExpiry = await ctx.app.inject({
      method: 'GET',
      url: `/api/rounds/${expRound.id}/reveal`,
    });
    expect(revealAfterExpiry.statusCode).toBe(409);

    const refund = chain.claimTimeout(expRound.id, kpExp.publicKey());
    expect(refund).toBe(10_000_000n);
  });

  // ---------------------------------------------------------------------------
  // 10. Profile Total Won across no rounds, lost round, and withdrawn won round
  // ---------------------------------------------------------------------------
  it('computes profile totalWonStroops across no rounds, lost rounds, and won rounds even after withdrawal', async () => {
    const { ctx, chain } = await setup();
    const bank = ctx.questionBank.questions;
    const player = Keypair.random();
    const addr = player.publicKey();
    const sess = await authenticatePlayer(ctx.app, player);

    // Case 1: No rounds yet -> Total Won is 0.
    const emptyProfile = await ctx.app.inject({ method: 'GET', url: `/api/profile/${addr}` });
    expect(emptyProfile.statusCode).toBe(200);
    expect(emptyProfile.json().stats).toMatchObject({
      totalRounds: 0,
      resolvedRounds: 0,
      wins: 0,
      totalStakedStroops: '0',
      totalWonStroops: '0',
      owedStroops: '0',
    });

    // Case 2: Lost resolved round (score 4 -> payout 0) -> Total Won remains 0.
    const lostRound = chain.stakeRound({ player: addr, stake: 10_000_000n });
    const lostQ = (
      await ctx.app.inject({
        method: 'POST',
        url: '/api/round-questions',
        headers: { authorization: `Bearer ${sess.token}` },
        payload: { roundId: lostRound.id, category: 'History' },
      })
    ).json() as { questions: PublicQuestion[] };
    const lostAnswers = lostQ.questions.map((item, idx) => {
      const correct = bank.find((b) => b.id === item.id)!.answerIndex;
      return idx < 4 ? correct : (correct + 1) % 4;
    });
    const lostVerify = await ctx.app.inject({
      method: 'POST',
      url: '/api/verify-round',
      headers: { authorization: `Bearer ${sess.token}` },
      payload: { roundId: lostRound.id, answers: lostAnswers },
    });
    expect(lostVerify.statusCode).toBe(200);
    expect(lostVerify.json().payoutStroops).toBe('0');

    const afterLoss = await ctx.app.inject({ method: 'GET', url: `/api/profile/${addr}` });
    expect(afterLoss.json().stats).toMatchObject({
      totalRounds: 1,
      resolvedRounds: 1,
      wins: 0,
      totalStakedStroops: '10000000',
      totalWonStroops: '0',
      owedStroops: '0',
    });

    // Case 3: Won resolved round (2 XLM stake, score 8 -> 3 XLM payout), then player withdraws all owed.
    const wonRound = chain.stakeRound({ player: addr, stake: 20_000_000n });
    const wonQ = (
      await ctx.app.inject({
        method: 'POST',
        url: '/api/round-questions',
        headers: { authorization: `Bearer ${sess.token}` },
        payload: { roundId: wonRound.id, category: 'Mathematics' },
      })
    ).json() as { questions: PublicQuestion[] };
    const wonAnswers = wonQ.questions.map((item, idx) => {
      const correct = bank.find((b) => b.id === item.id)!.answerIndex;
      return idx < 8 ? correct : (correct + 1) % 4;
    });
    const wonVerify = await ctx.app.inject({
      method: 'POST',
      url: '/api/verify-round',
      headers: { authorization: `Bearer ${sess.token}` },
      payload: { roundId: wonRound.id, answers: wonAnswers },
    });
    expect(wonVerify.statusCode).toBe(200);
    expect(wonVerify.json().payoutStroops).toBe('30000000');

    // Player withdraws the 3 XLM payout so on-chain owed drops to 0.
    const withdrawn = chain.withdraw(addr);
    expect(withdrawn).toBe(30_000_000n);
    expect(await chain.getOwed(addr, DEFAULT_XLM_SAC_ID)).toBe(0n);

    // Total Won must STILL equal 3 XLM (30000000 stroops) after withdrawal.
    const afterWithdraw = await ctx.app.inject({ method: 'GET', url: `/api/profile/${addr}` });
    expect(afterWithdraw.statusCode).toBe(200);
    expect(afterWithdraw.json().stats).toMatchObject({
      totalRounds: 2,
      resolvedRounds: 2,
      wins: 1,
      totalStakedStroops: '30000000',
      totalWonStroops: '30000000',
      owedStroops: '0',
    });
  });
});
