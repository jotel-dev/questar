import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import { mapContractError } from '../lib/questarContract';
import { recentStats } from './Profile';
import { Results, type QuizResultView } from './Results';

it('uses all returned stakes but only settled scores and winnings', () => {
  const rounds = [
    { status: 'served', score: null, stakeStroops: '10000000', payoutStroops: null },
    { status: 'resolved', score: 8, stakeStroops: '20000000', payoutStroops: '30000000' },
    { status: 'resolved', score: 0, stakeStroops: '10000000', payoutStroops: '0' },
    { status: 'pending', score: 10, stakeStroops: '10000000', payoutStroops: '20000000' },
  ];
  expect(recentStats(rounds)).toEqual({
    'Win rate': '50%', 'Best score': '8/10', 'Total staked': '5 XLM', 'Total won': '3 XLM',
  });
  expect(recentStats([])['Win rate']).toBe('—');
});
it('explains an insufficient balance', () => {
  expect(mapContractError(new Error('tx_insufficient_balance'))).toContain('test XLM');
});
it.each([
  ['pending', 'Awaiting settlement', 'No credit yet'],
  ['confirmed', 'Confirmed', 'Payout credited'],
  ['expired', 'Settlement expired', 'No credit yet'],
] as const)('shows the %s settlement state and transaction controls', (settlementStatus, label, credit) => {
  const result: QuizResultView = { mode: 'staked', score: 7, total: 10, category: 'History',
    payoutStroops: '12000000', settlementStatus, questions: [], playerAnswers: [], reveal: null,
    commitmentHash: 'commitment', commitTxHash: 'transaction' };
  const html = renderToStaticMarkup(createElement(Results, {
    result, walletAddress: null, owedStroops: 0n, withdrawTxHash: null, actionBusy: false,
    actionError: null, onWithdraw: async () => {}, onPlayAgain: () => {}, onRevealLoaded: () => {},
  }));
  for (const text of ['Committed', 'Scored', 'Settled', 'Withdrawable', label, credit,
    'Copy commitment transaction hash', 'What does Verified mean?']) expect(html).toContain(text);
});
