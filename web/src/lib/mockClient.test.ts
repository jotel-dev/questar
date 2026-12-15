import { describe, expect, it } from 'vitest';
import {
  bytesToHex,
  computeAnswerCommit,
  encodeAnswerKey,
  utf8ToBytes,
} from './crypto';
import { formatQuestarError, QuestarContractError } from './errors';
import { MockQuestarClient } from './mockClient';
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
});
