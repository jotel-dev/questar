import { useEffect, useState } from 'react';
import { TxLink } from '../components/TxLink';
import { formatQuestarError } from '../lib/errors';
import type { QuestarClient } from '../lib/client';
import { formatTokenAmount, shortenAddress } from '../lib/stellar';
import type { Quest, Submission } from '../types/questar';

interface ClaimPageProps {
  client: QuestarClient;
  quests: Quest[];
  selectedQuestId: bigint | null;
  activeWallet: string;
  onSelectQuest: (questId: bigint) => void;
  onClaimed: () => void;
  onGoToPlay: (questId: bigint) => void;
}

type ClaimStatusKind =
  | 'not_submitted'
  | 'below_threshold'
  | 'quest_full'
  | 'reserved'
  | 'claimed';

function resolveClaimStatus(
  quest: Quest,
  submission: Submission | null,
): ClaimStatusKind {
  if (!submission) return 'not_submitted';
  if (submission.claimed) return 'claimed';
  if (submission.score < quest.passThreshold) return 'below_threshold';
  if (!submission.reserved) return 'quest_full';
  return 'reserved';
}

export function ClaimPage({
  client,
  quests,
  selectedQuestId,
  activeWallet,
  onSelectQuest,
  onClaimed,
  onGoToPlay,
}: ClaimPageProps) {
  const activeQuest =
    quests.find((q) => q.id === selectedQuestId) ?? quests[0] ?? null;
  const meta = activeQuest ? client.getQuestMetadata(activeQuest.id) : null;

  const [submission, setSubmission] = useState<Submission | null>(null);
  const [claiming, setClaiming] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);
  const [claimTxHash, setClaimTxHash] = useState<string | null>(null);

  useEffect(() => {
    setErrorMsg(null);
    setSuccessMsg(null);
    if (!activeQuest) {
      setSubmission(null);
      return;
    }
    let cancelled = false;
    void client
      .getSubmission(activeQuest.id, activeWallet)
      .then((sub) => {
        if (!cancelled) setSubmission(sub);
      });
    return () => {
      cancelled = true;
    };
  }, [activeQuest, activeWallet, client, quests]);

  if (!activeQuest) {
    return (
      <section className="card">
        <h1>Claim Reward</h1>
        <p className="muted">No quests available yet.</p>
      </section>
    );
  }

  const symbol = meta?.tokenSymbol ?? 'XLM';
  const decimals = meta?.tokenDecimals ?? 7;
  const status = resolveClaimStatus(activeQuest, submission);
  const walletBalance = client.getWalletBalance(activeQuest.token, activeWallet);

  async function handleClaim() {
    if (!activeQuest) return;
    setErrorMsg(null);
    setSuccessMsg(null);
    setClaimTxHash(null);
    setClaiming(true);
    try {
      const { payout, txHash } = await client.claim({
        questId: activeQuest.id,
        player: activeWallet,
      });
      const updated = await client.getSubmission(activeQuest.id, activeWallet);
      setSubmission(updated);
      setClaimTxHash(txHash);
      setSuccessMsg(
        `Claimed ${formatTokenAmount(payout, decimals, symbol)} to ${shortenAddress(activeWallet)}.`,
      );
      onClaimed();
    } catch (err) {
      setErrorMsg(formatQuestarError(err));
    } finally {
      setClaiming(false);
    }
  }

  return (
    <section>
      <div className="page-header">
        <div>
          <h1>Claim Reward</h1>
          <p>
            Reserved winners can claim their fixed payout at any time — even
            after the quest deadline or sponsor reclaim.
          </p>
        </div>

        <div className="field" style={{ minWidth: '240px' }}>
          <label htmlFor="claim-quest-select">Select Quest</label>
          <select
            id="claim-quest-select"
            value={activeQuest.id.toString()}
            onChange={(e) => onSelectQuest(BigInt(e.target.value))}
          >
            {quests.map((q) => {
              const qMeta = client.getQuestMetadata(q.id);
              return (
                <option key={q.id.toString()} value={q.id.toString()}>
                  #{q.id.toString()} — {qMeta?.title ?? `Quest ${q.id.toString()}`}
                </option>
              );
            })}
          </select>
        </div>
      </div>

      <div className="card">
        <div className="card-title-row">
          <div>
            <h2>{meta?.title ?? `Quest #${activeQuest.id.toString()}`}</h2>
            <div className="muted" style={{ fontSize: '0.82rem' }}>
              Active wallet: <span className="mono">{shortenAddress(activeWallet)}</span>{' '}
              · Balance: <strong>{formatTokenAmount(walletBalance, decimals, symbol)}</strong>
            </div>
          </div>

          {status === 'reserved' && (
            <span className="badge badge-active">Reserved — Ready to Claim</span>
          )}
          {status === 'quest_full' && (
            <span className="badge badge-warning">Quest Full (Not Reserved)</span>
          )}
          {status === 'claimed' && (
            <span className="badge badge-info">Already Claimed</span>
          )}
          {status === 'below_threshold' && (
            <span className="badge badge-danger">Score Below Threshold</span>
          )}
          {status === 'not_submitted' && (
            <span className="badge badge-neutral">Not Submitted</span>
          )}
        </div>

        <div className="stats-row">
          <div className="stat-box">
            <div className="stat-label">Your Score</div>
            <div className="stat-value">
              {submission ? `${submission.score}%` : '—'}
            </div>
          </div>
          <div className="stat-box">
            <div className="stat-label">Pass Threshold</div>
            <div className="stat-value">&ge; {activeQuest.passThreshold}%</div>
          </div>
          <div className="stat-box">
            <div className="stat-label">Reward Per Winner</div>
            <div className="stat-value">
              {formatTokenAmount(activeQuest.rewardPerPass, decimals, symbol)}
            </div>
          </div>
        </div>

        {errorMsg && <div className="alert alert-error">{errorMsg}</div>}
        {successMsg && (
          <div className="alert alert-success">
            {successMsg}
            <TxLink txHash={claimTxHash} label="Claim Tx" />
          </div>
        )}

        {status === 'reserved' && (
          <div className="alert alert-success">
            Your reward slot is reserved in the contract&apos;s{' '}
            <code>unclaimed_owed</code> balance. Click below to withdraw{' '}
            <strong>
              {formatTokenAmount(activeQuest.rewardPerPass, decimals, symbol)}
            </strong>
            .
          </div>
        )}

        {status === 'quest_full' && (
          <div className="alert alert-warning">
            You passed with <strong>{submission?.score}%</strong>, but all{' '}
            {activeQuest.maxWinners} winner slots were already reserved before
            your submission (FCFS). Claiming will return the typed{' '}
            <code>MaxWinnersReached</code> error.
          </div>
        )}

        {status === 'claimed' && (
          <div className="alert alert-info">
            You have already claimed{' '}
            <strong>
              {formatTokenAmount(activeQuest.rewardPerPass, decimals, symbol)}
            </strong>{' '}
            for this quest. A repeat claim is blocked on-chain with{' '}
            <code>AlreadyClaimed</code>.
          </div>
        )}

        {status === 'below_threshold' && (
          <div className="alert alert-error">
            Your recorded score ({submission?.score}%) is below the{' '}
            {activeQuest.passThreshold}% pass threshold.
          </div>
        )}

        {status === 'not_submitted' && (
          <div className="alert alert-info">
            No submission recorded for this wallet on Quest #
            {activeQuest.id.toString()}. Play the quest before the deadline to
            qualify.
          </div>
        )}

        <div className="actions-row">
          {status === 'not_submitted' ? (
            <button
              type="button"
              className="btn btn-primary"
              onClick={() => onGoToPlay(activeQuest.id)}
            >
              Play Quest Now
            </button>
          ) : (
            <button
              type="button"
              className="btn btn-primary"
              disabled={claiming}
              onClick={handleClaim}
            >
              {claiming
                ? 'Claiming…'
                : status === 'reserved'
                  ? `Claim ${formatTokenAmount(activeQuest.rewardPerPass, decimals, symbol)}`
                  : 'Attempt Claim (Verify Contract Guard)'}
            </button>
          )}
        </div>
      </div>
    </section>
  );
}
