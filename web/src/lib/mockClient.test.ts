import { Buffer } from 'buffer';
import type { Client as BindingsClient } from 'questar-bindings';
import { describe, expect, it, vi } from 'vitest';
import {
  bytesToHex,
  computeAnswerCommit,
  encodeAnswerKey,
  utf8ToBytes,
} from './crypto';
import { formatQuestarError, QuestarContractError } from './errors';
import { MockQuestarClient } from './mockClient';
import { RealQuestarClient } from './realClient';
import { makeDemoAccountAddress, makeDemoContractAddress } from './stellar';

function okResult<T>(value: T) {
  return {
    isErr: () => false,
    unwrap: () => value,
    unwrapErr: () => {
      throw new Error('not err');
    },
  };
}

function errResult(code: number, message: string) {
  return {
    isErr: () => true,
    unwrap: () => {
      throw new Error(message);
    },
    unwrapErr: () => ({ code, message }),
  };
}

describe('Questar web crypto, error mapping, MockQuestarClient, and RealQuestarClient', () => {
  it('computes sha256(answers || salt) deterministically', async () => {
    const commit = await computeAnswerCommit(
      encodeAnswerKey(['A', 'C', 'B']),
      'salt-1',
    );
    expect(commit).toHaveLength(32);
    const commit2 = await computeAnswerCommit('A,C,B', 'salt-1');
    expect(bytesToHex(commit)).toBe(bytesToHex(commit2));
  });

  it('maps typed and raw Soroban contract errors to friendly UI copy', () => {
    expect(
      formatQuestarError(new QuestarContractError('MaxWinnersReached')),
    ).toContain('All winner slots');
    expect(
      formatQuestarError(new Error('HostError: Error(Contract, #18)')),
    ).toContain('Fee-on-transfer');
    expect(
      formatQuestarError(new Error('HostError: Error(Contract, #15)')),
    ).toContain('SHA-256');
  });

  it('enforces FCFS reservation, claim, reveal, and sponsor reclaim in MockQuestarClient', async () => {
    const client = new MockQuestarClient();
    const sponsor = makeDemoAccountAddress(1);
    const verifier = makeDemoAccountAddress(2);
    const p1 = makeDemoAccountAddress(3);
    const p2 = makeDemoAccountAddress(4);
    const token = makeDemoContractAddress(9);

    const answers = encodeAnswerKey(['B', 'A']);
    const salt = utf8ToBytes('orbit-salt');
    const commit = await computeAnswerCommit(answers, salt);

    const { questId } = await client.createQuest({
      sponsor,
      token,
      rewardPerPass: 100n,
      maxWinners: 1,
      passThreshold: 70,
      answerCommit: commit,
      deadline: client.getNow() + 60n,
      verifier,
    });

    await client.submitResult({
      questId,
      player: p1,
      score: 100,
      caller: verifier,
    });
    await client.submitResult({
      questId,
      player: p2,
      score: 100,
      caller: verifier,
    });

    const sub1 = await client.getSubmission(questId, p1);
    const sub2 = await client.getSubmission(questId, p2);
    expect(sub1?.reserved).toBe(true);
    expect(sub2?.reserved).toBe(false);

    await expect(client.claim({ questId, player: p2 })).rejects.toMatchObject({
      errorName: 'MaxWinnersReached',
    });

    expect((await client.claim({ questId, player: p1 })).payout).toBe(100n);
    await expect(client.claim({ questId, player: p1 })).rejects.toMatchObject({
      errorName: 'AlreadyClaimed',
    });

    await expect(client.reveal({ questId, answers, salt })).rejects.toMatchObject({
      errorName: 'DeadlineNotReached',
    });
    client.advanceTime(120n);
    await expect(
      client.reveal({ questId, answers: utf8ToBytes('WRONG'), salt }),
    ).rejects.toMatchObject({ errorName: 'InvalidReveal' });

    await client.reveal({ questId, answers, salt });
    const revealed = await client.getReveal(questId);
    expect(revealed).not.toBeNull();
    expect(bytesToHex(revealed!.answers)).toBe(bytesToHex(answers));

    await expect(client.reclaim({ questId, sponsor })).rejects.toMatchObject({
      errorName: 'NothingToReclaim',
    });
  });

  it('RealQuestarClient calls generated bindings for create_quest, get_quest, claim, and verifier endpoints with tx hashes', async () => {
    const sponsor = makeDemoAccountAddress(10);
    const player = makeDemoAccountAddress(11);
    const verifier = makeDemoAccountAddress(12);
    const token = makeDemoContractAddress(13);
    const commit = new Uint8Array(32).fill(0xab);

    const createTxHash = '11'.repeat(32);
    const submitTxHash = '22'.repeat(32);
    const claimTxHash = '33'.repeat(32);

    const stubBindings = {
      create_quest: vi.fn(async () => ({
        signAndSend: async () => ({
          result: okResult(7n),
          sendTransactionResponse: { hash: createTxHash },
        }),
      })),
      get_quest: vi.fn(async () => ({
        result: {
          id: 7n,
          sponsor,
          token,
          reward_per_pass: 10_000_000n,
          max_winners: 3,
          pass_threshold: 70,
          answer_commit: Buffer.from(commit),
          deadline: 2_000_000_000n,
          verifier,
          winners_claimed: 0,
          winners_reserved: 1,
          remaining_pool: 20_000_000n,
          unclaimed_owed: 10_000_000n,
          revealed: false,
          reclaimed: false,
        },
      })),
      get_submission: vi.fn(async () => ({
        result: { score: 90, reserved: true, claimed: false },
      })),
      claim: vi.fn(async () => ({
        signAndSend: async () => ({
          result: okResult(10_000_000n),
          sendTransactionResponse: { hash: claimTxHash },
        }),
      })),
      reclaim: vi.fn(async () => ({
        signAndSend: async () => ({
          result: errResult(17, 'NothingToReclaim'),
          sendTransactionResponse: { hash: '44'.repeat(32) },
        }),
      })),
      quest_count: vi.fn(async () => ({ result: 1n })),
    };

    const client = new RealQuestarClient(
      {
        contractId: 'CDDSGRKHZQAZPYJIETYOET3IDW5TYP6FKZRLAAVCBUHVRGKOXP6BHKQ2',
        rpcUrl: 'https://soroban-testnet.stellar.org',
        verifierUrl: 'http://localhost:8787',
      },
      {
        bindingsFactory: () => stubBindings as unknown as BindingsClient,
      },
    );

    // 1. create_quest returns questId + txHash
    const created = await client.createQuest({
      sponsor,
      token,
      rewardPerPass: 10_000_000n,
      maxWinners: 3,
      passThreshold: 70,
      answerCommit: commit,
      deadline: 2_000_000_000n,
      verifier,
    });
    expect(created).toEqual({ questId: 7n, txHash: createTxHash });

    // 2. get_quest maps snake_case binding struct into Quest domain object
    const quest = await client.getQuest(7n);
    expect(quest?.id).toBe(7n);
    expect(quest?.winnersReserved).toBe(1);
    expect(quest?.remainingPool).toBe(20_000_000n);

    // 3. claim returns payout + txHash
    const claimed = await client.claim({ questId: 7n, player });
    expect(claimed).toEqual({ payout: 10_000_000n, txHash: claimTxHash });

    // 4. Contract error variant unwraps to typed QuestarContractError
    await expect(
      client.reclaim({ questId: 7n, sponsor }),
    ).rejects.toMatchObject({
      errorName: 'NothingToReclaim',
    });

    // 5. Verifier questions + signed nonce verify flow returns real txHash
    const fetchMock = vi.fn(async (url: string) => {
      if (url.endsWith('/api/quests/7/questions')) {
        return new Response(
          JSON.stringify({
            questId: '7',
            title: 'Protocol 30 Quiz',
            questions: [
              {
                id: 'q1',
                prompt: 'Test prompt?',
                options: ['A: 1', 'B: 2', 'C: 3', 'D: 4'],
              },
            ],
          }),
          { status: 200 },
        );
      }
      if (url.endsWith('/api/nonce')) {
        return new Response(JSON.stringify({ nonce: 'deadbeef01' }), {
          status: 200,
        });
      }
      if (url.endsWith('/api/verify')) {
        return new Response(
          JSON.stringify({ score: 90, passed: true, txHash: submitTxHash }),
          { status: 200 },
        );
      }
      return new Response('{}', { status: 404 });
    });

    vi.stubGlobal('fetch', fetchMock);
    try {
      const questions = await client.getQuestQuestions(7n);
      expect(questions).toHaveLength(1);

      let signedChallenge = '';
      const res = await client.submitAnswersAndVerify({
        questId: 7n,
        player,
        answers: ['A'],
        signMessage: async (msg) => {
          signedChallenge = msg;
          return 'mock-sig-base64';
        },
      });
      expect(signedChallenge).toBe('questar:verify:7:deadbeef01');
      expect(res).toEqual({
        score: 90,
        passed: true,
        reserved: true,
        txHash: submitTxHash,
      });
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
