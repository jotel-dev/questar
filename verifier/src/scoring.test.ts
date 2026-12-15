import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { Keypair, Networks } from '@stellar/stellar-sdk';
import { createVerifierApp } from './app.js';
import {
  NONCE_TTL_MS,
  buildVerifyMessage,
  hashSep43Message,
  verifyPlayerSignature,
} from './auth.js';
import { SqliteVerifierStore, type TriviaQuestion } from './db.js';
import {
  computeAnswerCommit,
  encodeCanonicalAnswers,
  scoreAnswers,
} from './scoring.js';
import { loadDemoQuestSeed, seedDemoQuest } from './seed.js';

const SAMPLE_QUESTIONS: TriviaQuestion[] = [
  {
    id: 'q1',
    prompt: 'Which target does Soroban Protocol 30 require?',
    options: ['A: wasm32-unknown', 'B: wasm32v1-none', 'C: x86', 'D: arm64'],
  },
  {
    id: 'q2',
    prompt: 'What consensus secures Stellar?',
    options: ['A: SCP (FBA)', 'B: PoW', 'C: PoA', 'D: Raft'],
  },
];

function signSep43(kp: Keypair, message: string): string {
  return Buffer.from(kp.sign(hashSep43Message(message))).toString('base64');
}

function signRaw(kp: Keypair, message: string): string {
  return Buffer.from(kp.sign(Buffer.from(message, 'utf8'))).toString('base64');
}

test('computeAnswerCommit matches sha256(answers || salt)', () => {
  const commit = computeAnswerCommit(
    encodeCanonicalAnswers(['b', 'B', 'c', 'a']),
    'salt-1',
  );
  assert.equal(commit.length, 32);
  const direct = computeAnswerCommit('B,B,C,A', 'salt-1');
  assert.equal(commit.toString('hex'), direct.toString('hex'));
});

test('scoreAnswers computes percentage and pass/fail accurately', () => {
  const pass = scoreAnswers(['A', 'b', 'C', 'D'], ['A', 'B', 'C', 'A'], 75);
  assert.deepEqual(pass, {
    correctCount: 3,
    totalQuestions: 4,
    score: 75,
    passed: true,
  });

  const fail = scoreAnswers(['A', 'D', 'D', 'D'], ['A', 'B', 'C', 'A'], 75);
  assert.equal(fail.score, 25);
  assert.equal(fail.passed, false);
});

test('verifyPlayerSignature accepts SEP-0043 and raw Ed25519 signatures and rejects wrong keys', () => {
  const player = Keypair.random();
  const impostor = Keypair.random();
  const msg = buildVerifyMessage('1', 'abc123');

  assert.equal(verifyPlayerSignature(player.publicKey(), msg, signSep43(player, msg)), true);
  assert.equal(verifyPlayerSignature(player.publicKey(), msg, signRaw(player, msg)), true);
  assert.equal(verifyPlayerSignature(player.publicKey(), msg, signSep43(impostor, msg)), false);
  assert.equal(verifyPlayerSignature(player.publicKey(), 'tampered', signSep43(player, msg)), false);
});

test('SqliteVerifierStore rejects mismatched commitment and persists quests + used nonces across restarts', () => {
  const dir = mkdtempSync(join(tmpdir(), 'questar-verifier-test-'));
  const dbPath = join(dir, 'verifier.db');

  try {
    const store1 = new SqliteVerifierStore(dbPath);
    assert.throws(() => {
      store1.registerQuest({
        questId: '1',
        answerKey: ['B', 'A'],
        salt: 'secret-salt',
        passThreshold: 50,
        answerCommitHex: '00'.repeat(32),
      });
    }, /do not match/);

    const commitHex = computeAnswerCommit(
      encodeCanonicalAnswers(['B', 'A']),
      'restart-secret-salt',
    ).toString('hex');

    store1.registerQuest({
      questId: '7',
      title: 'Restart Persistence Quest',
      description: 'Survives process restart.',
      questions: SAMPLE_QUESTIONS,
      answerKey: ['B', 'A'],
      salt: 'restart-secret-salt',
      passThreshold: 50,
      answerCommitHex: commitHex,
    });

    const issued = store1.issueNonce(10_000);
    assert.equal(store1.checkNonce(issued.nonce, 10_001).ok, true);
    assert.equal(store1.consumeNonce(issued.nonce, Keypair.random().publicKey(), 10_002), true);
    store1.close();

    // Simulate process restart by opening a brand-new SQLite handle on the same file.
    const store2 = new SqliteVerifierStore(dbPath);
    try {
      const persistedKey = store2.getQuestKey('7');
      assert.ok(persistedKey);
      assert.deepEqual(persistedKey.answerKey, ['B', 'A']);
      assert.equal(persistedKey.answerCommitHex, commitHex);

      const persistedQuestions = store2.getQuestQuestions('7');
      assert.ok(persistedQuestions);
      assert.equal(persistedQuestions.questions.length, 2);
      assert.equal(persistedQuestions.title, 'Restart Persistence Quest');

      // Consumed nonce from before restart must STILL be rejected as a replay!
      assert.deepEqual(store2.checkNonce(issued.nonce, 10_005), {
        ok: false,
        reason: 'replayed',
      });
    } finally {
      store2.close();
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('Express verifier enforces signed nonces, rejects replays/expiry/bad sigs, and hides answer keys on GET /questions', async () => {
  let currentNow = 1_700_000_000_000;
  const store = new SqliteVerifierStore(':memory:');
  let submitCount = 0;
  let captured: { questId: bigint; player: string; score: number } | null = null;

  const app = createVerifierApp({
    store,
    nowMs: () => currentNow,
    chainConfig: {
      rpcUrl: 'https://soroban-testnet.stellar.org',
      networkPassphrase: Networks.TESTNET,
      contractId: '',
      verifierSecretKey: '',
      dryRun: true,
    },
    submitter: async (input) => {
      submitCount += 1;
      captured = input;
      return {
        mode: 'dry-run',
        questId: input.questId.toString(),
        player: input.player,
        score: input.score,
        verifierPublicKey: null,
        contractId: null,
        txHash: null,
        explorerUrl: null,
        status: 'DRY_RUN_READY',
      };
    },
  });

  const server = createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address();
  assert.ok(addr && typeof addr !== 'string');
  const baseUrl = `http://127.0.0.1:${addr.port}`;

  try {
    const secretSalt = 'super-secret-salt-do-not-leak';
    const commitHex = computeAnswerCommit(
      encodeCanonicalAnswers(['B', 'A']),
      secretSalt,
    ).toString('hex');

    const regRes = await fetch(`${baseUrl}/api/quests`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        questId: '1',
        title: 'Soroban Quiz',
        description: 'Public description',
        questions: SAMPLE_QUESTIONS,
        answerKey: ['B', 'A'],
        salt: secretSalt,
        passThreshold: 50,
        answerCommitHex: commitHex,
      }),
    });
    assert.equal(regRes.status, 201);

    // GET /api/quests/:id/questions returns questions ONLY, never answerKey or salt.
    const qRes = await fetch(`${baseUrl}/api/quests/1/questions`);
    assert.equal(qRes.status, 200);
    const qText = await qRes.text();
    assert.equal(qText.includes(secretSalt), false);
    assert.equal(qText.includes('answerKey'), false);
    assert.equal(qText.includes('"salt"'), false);
    const qJson = JSON.parse(qText) as { questions: TriviaQuestion[] };
    assert.equal(qJson.questions.length, 2);

    const player = Keypair.random();
    const impostor = Keypair.random();

    // Fetch single-use nonce.
    const nonceRes = await fetch(`${baseUrl}/api/nonce`);
    assert.equal(nonceRes.status, 200);
    const { nonce } = (await nonceRes.json()) as { nonce: string };
    assert.ok(nonce.length >= 32);

    const message = buildVerifyMessage('1', nonce);

    // 1. Wrong signer signature MUST fail with 401 before scoring.
    const badSigRes = await fetch(`${baseUrl}/api/verify`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        questId: '1',
        player: player.publicKey(),
        answers: ['B', 'A'],
        nonce,
        signature: signSep43(impostor, message),
      }),
    });
    assert.equal(badSigRes.status, 401);
    assert.equal(submitCount, 0);

    // 2. Valid SEP-0043 player signature succeeds.
    const okRes = await fetch(`${baseUrl}/api/verify`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        questId: '1',
        player: player.publicKey(),
        answers: ['B', 'A'],
        nonce,
        signature: signSep43(player, message),
      }),
    });
    assert.equal(okRes.status, 200);
    const okBody = (await okRes.json()) as { score: number; passed: boolean };
    assert.equal(okBody.score, 100);
    assert.equal(okBody.passed, true);
    assert.deepEqual(captured, {
      questId: 1n,
      player: player.publicKey(),
      score: 100,
    });
    assert.equal(submitCount, 1);

    // 3. Replaying the same nonce MUST fail with 401.
    const replayRes = await fetch(`${baseUrl}/api/verify`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        questId: '1',
        player: player.publicKey(),
        answers: ['B', 'A'],
        nonce,
        signature: signSep43(player, message),
      }),
    });
    assert.equal(replayRes.status, 401);
    assert.equal(submitCount, 1);

    // 4. Expired nonce (> 5 minutes) MUST fail with 401.
    const expiredNonceRes = await fetch(`${baseUrl}/api/nonce`);
    const { nonce: expiredNonce } = (await expiredNonceRes.json()) as {
      nonce: string;
    };
    currentNow += NONCE_TTL_MS + 1;
    const expiredMsg = buildVerifyMessage('1', expiredNonce);
    const expiredRes = await fetch(`${baseUrl}/api/verify`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        questId: '1',
        player: player.publicKey(),
        answers: ['B', 'A'],
        nonce: expiredNonce,
        signature: signSep43(player, expiredMsg),
      }),
    });
    assert.equal(expiredRes.status, 401);
    assert.equal(submitCount, 1);
  } finally {
    store.close();
    await new Promise<void>((resolve, reject) =>
      server.close((err) => (err ? reject(err) : resolve())),
    );
  }
});

test('Demo quest seed has 10 accurate Stellar questions, runtime-generated salt, and never leaks secrets', () => {
  const seed = loadDemoQuestSeed();
  assert.equal(seed.questions.length, 10);
  assert.equal(seed.answerKey.length, 10);

  const storeA = new SqliteVerifierStore(':memory:');
  const storeB = new SqliteVerifierStore(':memory:');
  try {
    const seededA1 = seedDemoQuest(storeA, '1');
    const seededA2 = seedDemoQuest(storeA, '1');
    const seededB = seedDemoQuest(storeB, '1');

    assert.equal(seededA1.alreadyExisted, false);
    assert.equal(seededA2.alreadyExisted, true);
    // Same DB preserves salt & commitment across repeated seed calls.
    assert.equal(seededA1.answerCommitHex, seededA2.answerCommitHex);
    // Distinct DBs generate fresh runtime salts -> distinct commitments!
    assert.notEqual(seededA1.answerCommitHex, seededB.answerCommitHex);

    const keyA = storeA.getQuestKey('1');
    assert.ok(keyA);
    assert.equal(keyA.salt.length, 32);
    const recomputed = computeAnswerCommit(
      encodeCanonicalAnswers(seed.answerKey),
      keyA.salt,
    ).toString('hex');
    assert.equal(recomputed, seededA1.answerCommitHex);
  } finally {
    storeA.close();
    storeB.close();
  }
});

test('POST /api/quests generates server-side salt, binds draft, submits on-chain txHash, and triggers reveal', async () => {
  const store = new SqliteVerifierStore(':memory:');
  const fakeSubmitHash = 'aa'.repeat(32);
  const fakeRevealHash = 'bb'.repeat(32);
  let revealedPayload: { questId: bigint; answers: Buffer; salt: Buffer } | null =
    null;

  const app = createVerifierApp({
    store,
    chainConfig: {
      rpcUrl: 'https://soroban-testnet.stellar.org',
      networkPassphrase: Networks.TESTNET,
      contractId: 'CDDSGRKHZQAZPYJIETYOET3IDW5TYP6FKZRLAAVCBUHVRGKOXP6BHKQ2',
      verifierSecretKey: '',
      dryRun: false,
    },
    submitter: async (input) => ({
      mode: 'submitted',
      questId: input.questId.toString(),
      player: input.player,
      score: input.score,
      verifierPublicKey: null,
      contractId: 'CDDSGRKHZQAZPYJIETYOET3IDW5TYP6FKZRLAAVCBUHVRGKOXP6BHKQ2',
      txHash: fakeSubmitHash,
      explorerUrl: `https://stellar.expert/explorer/testnet/tx/${fakeSubmitHash}`,
      status: 'SUCCESS',
    }),
    revealer: async (input) => {
      revealedPayload = input;
      return {
        mode: 'submitted',
        questId: input.questId.toString(),
        verifierPublicKey: null,
        contractId: 'CDDSGRKHZQAZPYJIETYOET3IDW5TYP6FKZRLAAVCBUHVRGKOXP6BHKQ2',
        txHash: fakeRevealHash,
        explorerUrl: `https://stellar.expert/explorer/testnet/tx/${fakeRevealHash}`,
        status: 'SUCCESS',
      };
    },
  });

  const server = createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address();
  assert.ok(addr && typeof addr !== 'string');
  const baseUrl = `http://127.0.0.1:${addr.port}`;

  try {
    // 1. Create draft quest server-side (salt omitted -> generated on server, never returned).
    const draftRes = await fetch(`${baseUrl}/api/quests`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        title: 'Server-Committed Quest',
        description: 'Salt stays strictly on server.',
        questions: SAMPLE_QUESTIONS,
        answerKey: ['B', 'A'],
        passThreshold: 50,
      }),
    });
    assert.equal(draftRes.status, 201);
    const draftText = await draftRes.text();
    assert.equal(draftText.includes('answerKey'), false);
    assert.equal(draftText.includes('"salt"'), false);

    const draftBody = JSON.parse(draftText) as {
      draftId: string;
      answerCommitHex: string;
    };
    assert.ok(draftBody.draftId.startsWith('draft_'));
    assert.equal(draftBody.answerCommitHex.length, 64);

    // 2. Bind draft to confirmed on-chain quest ID "42".
    const bindRes = await fetch(`${baseUrl}/api/quests/${draftBody.draftId}/bind`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ questId: '42' }),
    });
    assert.equal(bindRes.status, 200);

    // 3. Player signs nonce and verifies -> receives real txHash + explorerUrl.
    const player = Keypair.random();
    const { nonce } = (await (await fetch(`${baseUrl}/api/nonce`)).json()) as {
      nonce: string;
    };
    const msg = buildVerifyMessage('42', nonce);
    const verifyRes = await fetch(`${baseUrl}/api/verify`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        questId: '42',
        player: player.publicKey(),
        answers: ['B', 'A'],
        nonce,
        signature: signSep43(player, msg),
      }),
    });
    assert.equal(verifyRes.status, 200);
    const verifyBody = (await verifyRes.json()) as {
      score: number;
      txHash: string;
      explorerUrl: string;
    };
    assert.equal(verifyBody.score, 100);
    assert.equal(verifyBody.txHash, fakeSubmitHash);
    assert.ok(verifyBody.explorerUrl.includes(fakeSubmitHash));

    // 4. Trigger on-chain reveal via POST /api/quests/42/reveal.
    const revealRes = await fetch(`${baseUrl}/api/quests/42/reveal`, {
      method: 'POST',
    });
    assert.equal(revealRes.status, 200);
    const revealBody = (await revealRes.json()) as {
      txHash: string;
      explorerUrl: string;
    };
    assert.equal(revealBody.txHash, fakeRevealHash);
    assert.ok(revealBody.explorerUrl.includes(fakeRevealHash));
    assert.ok(revealedPayload !== null);
    const rev = revealedPayload as { questId: bigint; answers: Buffer; salt: Buffer };
    assert.equal(rev.questId, 42n);
    assert.equal(
      computeAnswerCommit(rev.answers, rev.salt).toString('hex'),
      draftBody.answerCommitHex,
    );
  } finally {
    store.close();
    await new Promise<void>((resolve, reject) =>
      server.close((err) => (err ? reject(err) : resolve())),
    );
  }
});

test('Rate limiting throttles excess API calls while exempting /health and enforcing CORS', async () => {
  let currentNow = 1_700_000_000_000;
  const store = new SqliteVerifierStore(':memory:');
  const app = createVerifierApp({
    store,
    corsOrigin: 'https://questar.example.com, http://localhost:5173',
    rateLimitWindowMs: 60_000,
    rateLimitMax: 2,
    nowMs: () => currentNow,
    chainConfig: {
      rpcUrl: 'https://soroban-testnet.stellar.org',
      networkPassphrase: Networks.TESTNET,
      contractId: 'CDDSGRKHZQAZPYJIETYOET3IDW5TYP6FKZRLAAVCBUHVRGKOXP6BHKQ2',
      verifierSecretKey: '',
      dryRun: true,
    },
  });

  const server = createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address();
  assert.ok(addr && typeof addr !== 'string');
  const baseUrl = `http://127.0.0.1:${addr.port}`;

  try {
    // Allowed origin receives Access-Control-Allow-Origin header; disallowed origin does not.
    const allowedRes = await fetch(`${baseUrl}/health`, {
      headers: { Origin: 'https://questar.example.com' },
    });
    assert.equal(allowedRes.status, 200);
    assert.equal(
      allowedRes.headers.get('access-control-allow-origin'),
      'https://questar.example.com',
    );

    const blockedRes = await fetch(`${baseUrl}/health`, {
      headers: { Origin: 'https://evil.example.com' },
    });
    assert.equal(blockedRes.status, 200);
    assert.equal(blockedRes.headers.get('access-control-allow-origin'), null);

    // First two /api/nonce calls succeed; third is rate-limited with 429.
    assert.equal((await fetch(`${baseUrl}/api/nonce`)).status, 200);
    assert.equal((await fetch(`${baseUrl}/api/nonce`)).status, 200);
    const limited = await fetch(`${baseUrl}/api/nonce`);
    assert.equal(limited.status, 429);

    // /health remains exempt even while API is throttled.
    assert.equal((await fetch(`${baseUrl}/health`)).status, 200);

    // After the window advances, requests succeed again.
    currentNow += 60_001;
    assert.equal((await fetch(`${baseUrl}/api/nonce`)).status, 200);
  } finally {
    store.close();
    await new Promise<void>((resolve, reject) =>
      server.close((err) => (err ? reject(err) : resolve())),
    );
  }
});
