import { useEffect, useState } from 'react';
import { TxLink } from '../components/TxLink';
import {
  bytesEqual,
  bytesToHex,
  bytesToUtf8,
  computeAnswerCommit,
  utf8ToBytes,
} from '../lib/crypto';
import { formatQuestarError } from '../lib/errors';
import type { QuestarClient } from '../lib/client';
import {
  formatTimeRemaining,
  formatTimestamp,
  formatTokenAmount,
  shortenAddress,
} from '../lib/stellar';
import type { AnswerReveal, Quest } from '../types/questar';

interface RevealPageProps {
  client: QuestarClient;
  quests: Quest[];
  selectedQuestId: bigint | null;
  activeWallet: string;
  now: bigint;
  onSelectQuest: (questId: bigint) => void;
  onMutated: () => void;
}

export function RevealPage({
  client,
  quests,
  selectedQuestId,
  activeWallet,
  now,
  onSelectQuest,
  onMutated,
}: RevealPageProps) {
  const activeQuest =
    quests.find((q) => q.id === selectedQuestId) ?? quests[0] ?? null;
  const meta = activeQuest ? client.getQuestMetadata(activeQuest.id) : null;

  const [answersInput, setAnswersInput] = useState('');
  const [saltInput, setSaltInput] = useState('');
  const [previewHash, setPreviewHash] = useState('');
  const [previewMatches, setPreviewMatches] = useState<boolean | null>(null);
  const [storedReveal, setStoredReveal] = useState<AnswerReveal | null>(null);
  const [revealError, setRevealError] = useState<string | null>(null);
  const [revealSuccess, setRevealSuccess] = useState<string | null>(null);
  const [revealTxHash, setRevealTxHash] = useState<string | null>(null);
  const [reclaimError, setReclaimError] = useState<string | null>(null);
  const [reclaimSuccess, setReclaimSuccess] = useState<string | null>(null);
  const [reclaimTxHash, setReclaimTxHash] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    setRevealError(null);
    setRevealSuccess(null);
    setReclaimError(null);
    setReclaimSuccess(null);
    setAnswersInput('');
    setSaltInput('');

    if (!activeQuest) {
      setStoredReveal(null);
      return;
    }
    let cancelled = false;
    void client.getReveal(activeQuest.id).then((rev) => {
      if (!cancelled) setStoredReveal(rev);
    });
    return () => {
      cancelled = true;
    };
  }, [activeQuest, client, quests]);

  useEffect(() => {
    if (!activeQuest || (!answersInput && !saltInput)) {
      setPreviewHash('');
      setPreviewMatches(null);
      return;
    }
    let cancelled = false;
    void computeAnswerCommit(answersInput, saltInput).then((digest) => {
      if (!cancelled) {
        setPreviewHash(bytesToHex(digest));
        setPreviewMatches(bytesEqual(digest, activeQuest.answerCommit));
      }
    });
    return () => {
      cancelled = true;
    };
  }, [activeQuest, answersInput, saltInput]);

  if (!activeQuest) {
    return (
      <section className="card">
        <h1>Reveal &amp; Reclaim</h1>
        <p className="muted">No quests available yet.</p>
      </section>
    );
  }

  const ended = now >= activeQuest.deadline;
  const symbol = meta?.tokenSymbol ?? 'XLM';
  const decimals = meta?.tokenDecimals ?? 7;

  function handlePrefillLocalKey() {
    if (!meta?.localAnswerKey || !meta.localSalt) return;
    setAnswersInput(meta.localAnswerKey.join(','));
    setSaltInput(meta.localSalt);
  }

  async function handleReveal(e: React.FormEvent) {
    e.preventDefault();
    if (!activeQuest) return;
    setRevealError(null);
    setRevealSuccess(null);
    setRevealTxHash(null);
    setBusy(true);
    try {
      const { txHash } = await client.reveal({
        questId: activeQuest.id,
        answers: utf8ToBytes(answersInput),
        salt: utf8ToBytes(saltInput),
      });
      const rev = await client.getReveal(activeQuest.id);
      setStoredReveal(rev);
      setRevealTxHash(txHash);
      setRevealSuccess(
        'Answer key verified against on-chain SHA-256 commitment and stored permanently.',
      );
      onMutated();
    } catch (err) {
      setRevealError(formatQuestarError(err));
    } finally {
      setBusy(false);
    }
  }

  async function handleVerifierReveal() {
    if (!activeQuest || !client.revealViaVerifier) return;
    setRevealError(null);
    setRevealSuccess(null);
    setRevealTxHash(null);
    setBusy(true);
    try {
      const { txHash } = await client.revealViaVerifier(activeQuest.id);
      const rev = await client.getReveal(activeQuest.id).catch(() => null);
      setStoredReveal(rev);
      setRevealTxHash(txHash);
      setRevealSuccess(
        'Verifier revealed and verified the answer key on-chain.',
      );
      onMutated();
    } catch (err) {
      setRevealError(formatQuestarError(err));
    } finally {
      setBusy(false);
    }
  }

  async function handleReclaim() {
    if (!activeQuest) return;
    setReclaimError(null);
    setReclaimSuccess(null);
    setReclaimTxHash(null);
    setBusy(true);
    try {
      const { amount: recovered, txHash } = await client.reclaim({
        questId: activeQuest.id,
        sponsor: activeWallet,
      });
      setReclaimTxHash(txHash);
      setReclaimSuccess(
        `Recovered ${formatTokenAmount(recovered, decimals, symbol)} in uncommitted funds back to ${shortenAddress(activeWallet)}.`,
      );
      onMutated();
    } catch (err) {
      setReclaimError(formatQuestarError(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <section>
      <div className="page-header">
        <div>
          <h1>Reveal Answer Key &amp; Sponsor Reclaim</h1>
          <p>
            Once a quest&apos;s deadline passes, anyone holding the preimage can
            reveal and verify the answer key on-chain, and the sponsor can
            reclaim uncommitted pool tokens.
          </p>
        </div>

        <div className="field" style={{ minWidth: '240px' }}>
          <label htmlFor="reveal-quest-select">Select Quest</label>
          <select
            id="reveal-quest-select"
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

      <div className="grid-2">
        <div className="card">
          <div className="card-title-row">
            <h2>1. On-Chain Answer Reveal</h2>
            <span className={`badge ${ended ? 'badge-active' : 'badge-warning'}`}>
              {ended ? 'Unlocked' : formatTimeRemaining(activeQuest.deadline, now)}
            </span>
          </div>

          <div className="commit-preview">
            <div className="stat-label">Committed Hash (on-chain)</div>
            <div className="mono">{bytesToHex(activeQuest.answerCommit)}</div>
            <div className="muted" style={{ fontSize: '0.76rem' }}>
              Deadline: {formatTimestamp(activeQuest.deadline)}
            </div>
          </div>

          {revealError && <div className="alert alert-error">{revealError}</div>}
          {revealSuccess && (
            <div className="alert alert-success">
              {revealSuccess}
              <TxLink txHash={revealTxHash} label="Reveal Tx" />
            </div>
          )}

          {storedReveal ? (
            <div className="alert alert-success">
              <strong>Verified Answer Key Stored On-Chain</strong>
              <div style={{ marginTop: '0.4rem' }}>
                Answers:{' '}
                <code className="mono">{bytesToUtf8(storedReveal.answers)}</code>
              </div>
              <div>
                Salt:{' '}
                <code className="mono">{bytesToUtf8(storedReveal.salt)}</code>
              </div>
            </div>
          ) : (
            <form
              onSubmit={handleReveal}
              style={{ display: 'flex', flexDirection: 'column', gap: '0.75rem' }}
            >
              <div className="field">
                <label htmlFor="reveal-answers">Canonical Answers (CSV)</label>
                <input
                  id="reveal-answers"
                  className="mono"
                  value={answersInput}
                  onChange={(e) => setAnswersInput(e.target.value)}
                  placeholder="e.g. B,B,C,A"
                />
              </div>

              <div className="field">
                <label htmlFor="reveal-salt">Commitment Salt</label>
                <input
                  id="reveal-salt"
                  className="mono"
                  value={saltInput}
                  onChange={(e) => setSaltInput(e.target.value)}
                  placeholder="Secret salt used when creating the quest"
                />
              </div>

              {previewHash && (
                <div
                  className={`alert ${
                    previewMatches ? 'alert-success' : 'alert-warning'
                  }`}
                >
                  <div style={{ fontWeight: 600 }}>
                    {previewMatches
                      ? 'SHA-256 matches on-chain commitment'
                      : 'SHA-256 does NOT match on-chain commitment'}
                  </div>
                  <div className="mono" style={{ fontSize: '0.75rem' }}>
                    {previewHash}
                  </div>
                </div>
              )}

              <div className="actions-row">
                <button
                  type="submit"
                  className="btn btn-primary"
                  disabled={busy}
                >
                  {busy ? 'Revealing…' : 'Verify & Reveal On-Chain'}
                </button>
                {meta?.localAnswerKey && meta.localSalt && (
                  <button
                    type="button"
                    className="btn btn-sm"
                    onClick={handlePrefillLocalKey}
                  >
                    Fill Demo Key
                  </button>
                )}
                {!client.isMock && client.revealViaVerifier && (
                  <button
                    type="button"
                    className="btn btn-sm"
                    disabled={busy}
                    onClick={handleVerifierReveal}
                  >
                    Reveal via Verifier
                  </button>
                )}
              </div>
            </form>
          )}
        </div>

        <div className="card">
          <div className="card-title-row">
            <h2>2. Sponsor Reclaim</h2>
            <span
              className={`badge ${
                activeQuest.reclaimed
                  ? 'badge-neutral'
                  : ended
                    ? 'badge-active'
                    : 'badge-warning'
              }`}
            >
              {activeQuest.reclaimed
                ? 'Reclaimed'
                : ended
                  ? 'Unlocked'
                  : 'Locked until deadline'}
            </span>
          </div>

          <p className="muted" style={{ margin: 0, fontSize: '0.88rem' }}>
            Only the sponsor (
            <span className="mono">{shortenAddress(activeQuest.sponsor)}</span>)
            may reclaim uncommitted <code>remaining_pool</code> funds. Reserved
            winner payouts in <code>unclaimed_owed</code> remain protected in the
            contract.
          </p>

          <div className="stats-row">
            <div className="stat-box">
              <div className="stat-label">Reclaimable Pool</div>
              <div className="stat-value">
                {formatTokenAmount(activeQuest.remainingPool, decimals, symbol)}
              </div>
            </div>
            <div className="stat-box">
              <div className="stat-label">Protected Owed</div>
              <div className="stat-value">
                {formatTokenAmount(activeQuest.unclaimedOwed, decimals, symbol)}
              </div>
            </div>
            <div className="stat-box">
              <div className="stat-label">Winners Claimed</div>
              <div className="stat-value">
                {activeQuest.winnersClaimed} / {activeQuest.winnersReserved}
              </div>
            </div>
          </div>

          {reclaimError && <div className="alert alert-error">{reclaimError}</div>}
          {reclaimSuccess && (
            <div className="alert alert-success">
              {reclaimSuccess}
              <TxLink txHash={reclaimTxHash} label="Reclaim Tx" />
            </div>
          )}

          <div className="actions-row">
            <button
              type="button"
              className="btn btn-primary"
              disabled={busy}
              onClick={handleReclaim}
            >
              {busy ? 'Reclaiming…' : 'Reclaim Uncommitted Funds'}
            </button>
          </div>
        </div>
      </div>
    </section>
  );
}
