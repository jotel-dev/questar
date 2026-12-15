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

describe('Questar web crypto, error mapping, and MockQuestarClient', () => {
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
    expect(formatQuestarError(new QuestarContractError('MaxWinnersReached'))).toContain(
      'All winner slots',
    );
    expect(formatQuestarError(new Error('HostError: Error(Contract, #18)'))).toContain(
      'Fee-on-transfer',
    );
    expect(formatQuestarError(new Error('HostError: Error(Contract, #15)'))).toContain(
      'SHA-256',
    );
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

    const questId = await client.createQuest({
      sponsor,
      token,
      rewardPerPass: 100n,
      maxWinners: 1,
      passThreshold: 70,
      answerCommit: commit,
      deadline: client.getNow() + 60n,
      verifier,
    });

    await client.submitResult({ questId, player: p1, score: 100, caller: verifier });
    await client.submitResult({ questId, player: p2, score: 100, caller: verifier });

    const sub1 = await client.getSubmission(questId, p1);
    const sub2 = await client.getSubmission(questId, p2);
    expect(sub1?.reserved).toBe(true);
    expect(sub2?.reserved).toBe(false);

    // Oversubscribed player p2 fails with MaxWinnersReached.
    await expect(client.claim({ questId, player: p2 })).rejects.toMatchObject({
      errorName: 'MaxWinnersReached',
    });

    // Reserved player p1 succeeds; double claim fails.
    expect(await client.claim({ questId, player: p1 })).toBe(100n);
    await expect(client.claim({ questId, player: p1 })).rejects.toMatchObject({
      errorName: 'AlreadyClaimed',
    });

    // Reveal locked before deadline, succeeds after deadline with matching preimage.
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

    // Reclaim fails because all slots were reserved.
    await expect(client.reclaim({ questId, sponsor })).rejects.toMatchObject({
      errorName: 'NothingToReclaim',
    });
  });

  it('RealQuestarClient fetches questions, signs verifier nonce challenge, and throws not deployed yet on contract calls', async () => {
    const client = new RealQuestarClient({
      contractId: 'CDEMO',
      rpcUrl: 'https://soroban-testnet.stellar.org',
      verifierUrl: 'http://localhost:8787',
    });

    await expect(client.listQuests()).rejects.toThrow(/not deployed yet/i);
    await expect(client.getQuest(1n)).rejects.toThrow(/not deployed yet/i);

    const fetchMock = vi.fn(async (url: string) => {
      if (url.endsWith('/api/quests/1/questions')) {
        return new Response(
          JSON.stringify({
            questId: '1',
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
          JSON.stringify({ score: 100, passed: true }),
          { status: 200 },
        );
      }
      return new Response('{}', { status: 404 });
    });

    vi.stubGlobal('fetch', fetchMock);
    try {
      const questions = await client.getQuestQuestions(1n);
      expect(questions).toHaveLength(1);
      expect(questions[0].prompt).toBe('Test prompt?');

      let signedPayload = '';
      const res = await client.submitAnswersAndVerify({
        questId: 1n,
        player: makeDemoAccountAddress(5),
        answers: ['A'],
        signMessage: async (msg) => {
          signedPayload = msg;
          return 'mock-sig-base64';
        },
      });
      expect(signedPayload).toBe('questar:verify:1:deadbeef01');
      expect(res).toEqual({ score: 100, passed: true, reserved: true });
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
