import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import test from 'node:test';
import { Networks, StrKey } from '@stellar/stellar-sdk';
import { createVerifierApp } from './app.js';
import {
  QuestKeyStore,
  computeAnswerCommit,
  encodeCanonicalAnswers,
  scoreAnswers,
} from './scoring.js';

function demoAccount(seedByte: number): string {
  const raw = Buffer.alloc(32, seedByte);
  return StrKey.encodeEd25519PublicKey(raw);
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

test('QuestKeyStore rejects answer key whose hash mismatches commitment', () => {
  const store = new QuestKeyStore();
  assert.throws(() => {
    store.register({
      questId: '1',
      answerKey: ['A', 'B'],
      salt: 'secret-salt',
      passThreshold: 50,
      answerCommitHex: '00'.repeat(32),
    });
  }, /do not match/);
});

test('Express verifier API registers quest key, scores player, and invokes submitter', async () => {
  const store = new QuestKeyStore();
  let captured: { questId: bigint; player: string; score: number } | null = null;

  const app = createVerifierApp({
    keyStore: store,
    chainConfig: {
      rpcUrl: 'https://soroban-testnet.stellar.org',
      networkPassphrase: Networks.TESTNET,
      contractId: '',
      verifierSecretKey: '',
      dryRun: true,
    },
    submitter: async (input) => {
      captured = input;
      return {
        mode: 'dry-run',
        questId: input.questId.toString(),
        player: input.player,
        score: input.score,
        verifierPublicKey: null,
        contractId: null,
        txHash: null,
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
    const healthRes = await fetch(`${baseUrl}/health`);
    assert.equal(healthRes.status, 200);
    const health = (await healthRes.json()) as { ok: boolean; network: string };
    assert.equal(health.ok, true);
    assert.equal(health.network, 'testnet');

    const commitHex = computeAnswerCommit(
      encodeCanonicalAnswers(['B', 'A']),
      'demo-salt',
    ).toString('hex');

    const regRes = await fetch(`${baseUrl}/api/quests`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        questId: '1',
        answerKey: ['B', 'A'],
        salt: 'demo-salt',
        passThreshold: 50,
        answerCommitHex: commitHex,
      }),
    });
    assert.equal(regRes.status, 201);

    const player = demoAccount(7);
    const verifyRes = await fetch(`${baseUrl}/api/verify`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        questId: '1',
        player,
        answers: ['B', 'A'],
      }),
    });
    assert.equal(verifyRes.status, 200);
    const body = (await verifyRes.json()) as {
      score: number;
      passed: boolean;
      submission: { mode: string };
    };
    assert.equal(body.score, 100);
    assert.equal(body.passed, true);
    assert.equal(body.submission.mode, 'dry-run');
    assert.deepEqual(captured, { questId: 1n, player, score: 100 });

    // Invalid Stellar address rejected with 400.
    const badRes = await fetch(`${baseUrl}/api/verify`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        questId: '1',
        player: 'NOT_A_STELLAR_ADDRESS',
        answers: ['B', 'A'],
      }),
    });
    assert.equal(badRes.status, 400);
  } finally {
    await new Promise<void>((resolve, reject) =>
      server.close((err) => (err ? reject(err) : resolve())),
    );
  }
});
