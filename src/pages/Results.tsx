import {
  AlertCircle,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  ExternalLink,
  Loader2,
  RefreshCw,
  Share2,
  ShieldAlert,
  ShieldCheck,
  Wallet,
} from 'lucide-react';
import { useEffect, useState } from 'react';
import { ShareModal } from '../components/ShareModal';
import { fetchRoundReveal } from '../lib/api';
import {
  explorerTxUrl,
  formatXlm,
  getMultiplierLabel,
  questarContract,
  verifyRevealCommitment,
  type CommitmentVerificationResult,
  type PublicQuestion,
  type RevealData,
} from '../lib/questarContract';

export interface QuizResultView {
  mode: 'staked' | 'practice';
  roundId?: string;
  category: string;
  score: number;
  total: number;
  stakeStroops?: string;
  payoutStroops?: string;
  settlementStatus?: 'confirmed' | 'pending' | 'expired';
  stakeTxHash?: string | null;
  commitTxHash?: string | null;
  resolveTxHash?: string | null;
  commitmentHash?: string;
  questions: PublicQuestion[];
  playerAnswers: Array<number | null>;
  practiceCorrectAnswers?: number[];
  reveal: RevealData | null;
}

interface ResultsProps {
  result: QuizResultView;
  walletAddress: string | null;
  owedStroops: bigint;
  withdrawTxHash: string | null;
  actionBusy: boolean;
  actionError: string | null;
  onWithdraw: () => Promise<void>;
  onRevealLoaded: (reveal: RevealData, resolveTxHash: string | null) => void;
  onPlayAgain: () => void;
}

export function Results({
  result,
  walletAddress,
  owedStroops,
  withdrawTxHash,
  actionBusy,
  actionError,
  onWithdraw,
  onRevealLoaded,
  onPlayAgain,
}: ResultsProps) {
  const [shareOpen, setShareOpen] = useState(false);
  const [showRevealDetails, setShowRevealDetails] = useState(false);
  const [verifying, setVerifying] = useState(false);
  const [verifyError, setVerifyError] = useState<string | null>(null);
  const [verification, setVerification] = useState<CommitmentVerificationResult | null>(null);
  const [revealAttempt, setRevealAttempt] = useState(0);
  const [pollingError, setPollingError] = useState<string | null>(null);

  // If staked round is still pending confirmation, poll public reveal endpoint until confirmed.
  useEffect(() => {
    if (result.mode !== 'staked' || !result.roundId || result.reveal) return;
    if (result.settlementStatus === 'expired') return;

    let cancelled = false;
    const roundId = result.roundId;

    let timer: ReturnType<typeof setTimeout>;
    async function pollOnce() {
      try {
        const rev = await fetchRoundReveal(roundId);
        if (cancelled) return;
        setPollingError(null);
        onRevealLoaded(
          {
            roundId: rev.roundId,
            questions: rev.questions,
            answers: rev.answers,
            salt: rev.salt,
            canonicalJson: rev.canonicalJson,
            commitmentHash: rev.commitmentHash,
          },
          rev.resolveTxHash,
        );
      } catch (err) {
        if (cancelled) return;
        const msg = err instanceof Error ? err.message : String(err);
        if (!/unavailable until on-chain resolve/i.test(msg)) {
          setPollingError(msg);
          return;
        }
        timer = setTimeout(() => void pollOnce(), 3500);
      }
    }

    void pollOnce();
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [result.mode, result.roundId, result.reveal, result.settlementStatus, onRevealLoaded, revealAttempt]);

  // Browser SHA-256 verification against live on-chain get_commitment(roundId).
  async function runBrowserVerification(reveal: RevealData) {
    setVerifying(true);
    setVerifyError(null);
    try {
      const onChainHash = await questarContract.getCommitment(reveal.roundId);
      const checked = await verifyRevealCommitment(reveal, onChainHash);
      setVerification(checked);
    } catch (err) {
      setVerifyError(err instanceof Error ? err.message : String(err));
      setVerification(null);
    } finally {
      setVerifying(false);
    }
  }

  useEffect(() => {
    if (result.mode !== 'staked' || !result.reveal) return;
    let cancelled = false;
    const reveal = result.reveal;
    questarContract
      .getCommitment(reveal.roundId)
      .then((onChainHash) => verifyRevealCommitment(reveal, onChainHash))
      .then((checked) => {
        if (cancelled) return;
        setVerifyError(null);
        setVerification(checked);
      })
      .catch((err) => {
        if (cancelled) return;
        setVerifyError(err instanceof Error ? err.message : String(err));
        setVerification(null);
      })
      .finally(() => {
        if (!cancelled) setVerifying(false);
      });
    return () => {
      cancelled = true;
    };
  }, [result.mode, result.reveal]);

  const [helpOpen, setHelpOpen] = useState(false);
  const [copyStatus, setCopyStatus] = useState('');
  async function copyHash(label: string, hash: string) {
    try {
      await navigator.clipboard.writeText(hash);
      setCopyStatus(`${label} hash copied.`);
    } catch {
      setCopyStatus(`Copy manually: ${hash}`);
    }
  }
  const confirmed = result.settlementStatus === 'confirmed';
  const multiplier = getMultiplierLabel(result.score);
  const won = result.mode === 'staked' ? BigInt(result.payoutStroops ?? '0') > 0n : result.score >= 7;
  const revealedAnswers = result.reveal?.answers ?? result.practiceCorrectAnswers ?? null;

  return (
    <div className="stack" style={{ maxWidth: 840, margin: '0 auto', gap: '1.25rem' }}>
      <section className="card stack">
        <div className="row-between">
          <div className="row">
            <span className={`badge ${won ? 'badge-success' : 'badge-warning'}`}>
              {result.mode === 'staked'
                ? !confirmed ? (result.settlementStatus === 'expired' ? 'Settlement expired' : 'Awaiting settlement') : won
                  ? `Won ${multiplier}`
                  : 'House Pool Keeps Stake'
                : 'Practice Complete'}
            </span>
            <span className="badge">{result.category}</span>
            {result.roundId && <span className="badge">Round #{result.roundId}</span>}
          </div>

          <div className="row">
            <button type="button" className="btn btn-secondary btn-sm" onClick={() => setShareOpen(true)}>
              <Share2 size={14} />
              <span>Share</span>
            </button>
            <button type="button" className="btn btn-primary btn-sm" onClick={onPlayAgain}>
              Play Again
            </button>
          </div>
        </div>

        {result.mode === 'staked' && <ol className="round-steps" aria-label="Round status">
          <li><strong>Committed</strong>{result.commitmentHash ? 'Recorded' : 'Unknown'}</li>
          <li><strong>Scored</strong>{result.score}/{result.total}</li>
          <li><strong>Settled</strong>{confirmed ? 'Confirmed' : result.settlementStatus === 'expired' ? 'Expired' : 'Pending'}</li>
          <li><strong>Withdrawable</strong>{!confirmed ? 'No credit yet' : won ? 'Payout credited' : 'No payout'}</li>
        </ol>}
        <div className="grid-3">
          <div className="card-subtle">
            <div className="stat-label">Final Score</div>
            <div className="stat-value">
              {result.score} / {result.total}
            </div>
          </div>

          {result.mode === 'staked' ? (
            <>
              <div className="card-subtle">
                <div className="stat-label">Payout Multiplier</div>
                <div className="stat-value">{multiplier}</div>
              </div>
              <div className="card-subtle">
                <div className="stat-label">XLM Payout</div>
                <div className="stat-value">
                  {result.payoutStroops ? `${formatXlm(result.payoutStroops)} XLM` : '0 XLM'}
                </div>
              </div>
            </>
          ) : (
            <div className="card-subtle" style={{ gridColumn: 'span 2' }}>
              <div className="stat-label">Mode</div>
              <div className="stat-value" style={{ fontSize: '1.05rem' }}>
                Free Practice (No XLM staked)
              </div>
            </div>
          )}
        </div>

        {actionError && (
          <div className="alert alert-error">
            <AlertCircle size={18} style={{ flexShrink: 0, marginTop: 2 }} />
            <span>{actionError}</span>
          </div>
        )}

        {result.mode === 'staked' && walletAddress && owedStroops > 0n && (
          <div className="alert alert-success row-between" style={{ alignItems: 'center' }}>
            <div>
              <strong>{formatXlm(owedStroops)} XLM owed to your wallet on-chain.</strong> Sign{' '}
              <code>withdraw</code> to transfer it directly from the Soroban contract.
            </div>
            <button
              type="button"
              className="btn btn-success btn-sm"
              disabled={actionBusy}
              onClick={() => void onWithdraw()}
            >
              {actionBusy ? <Loader2 size={14} className="spin" /> : <Wallet size={14} />}
              <span>Withdraw {formatXlm(owedStroops)} XLM</span>
            </button>
          </div>
        )}

        {withdrawTxHash && (
          <div className="alert alert-success">
            <CheckCircle2 size={18} style={{ flexShrink: 0 }} />
            <span>
              Withdrawal confirmed!{' '}
              <a href={explorerTxUrl(withdrawTxHash)} target="_blank" rel="noreferrer">
                View withdraw transaction <ExternalLink size={12} />
              </a>
            </span>
          </div>
        )}

        {result.mode === 'staked' && (
          <div className="row" style={{ fontSize: '0.84rem' }}>
            {Object.entries({ Stake: result.stakeTxHash, Commitment: result.commitTxHash,
              Settlement: result.resolveTxHash, Withdrawal: withdrawTxHash }).map(([label, hash]) =>
              hash && <div key={label} className="row">
                <a href={explorerTxUrl(hash)} target="_blank" rel="noreferrer">{label} tx <ExternalLink size={12} /></a>
                <button className="btn btn-secondary btn-sm" onClick={() => void copyHash(label, hash)} aria-label={`Copy ${label.toLowerCase()} transaction hash`}>Copy</button>
              </div>)}
            <span role="status" className="mono">{copyStatus}</span>
          </div>
        )}
      </section>

      {/* On-Chain Commitment Verification Panel */}
      {result.mode === 'staked' && (
        <section className="card stack">
          <div className="verify-help" onMouseLeave={() => setHelpOpen(false)}>
            <button className="btn btn-secondary btn-sm" aria-expanded={helpOpen}
              aria-describedby={helpOpen ? 'verified-help' : undefined}
              onFocus={() => setHelpOpen(true)} onBlur={() => setHelpOpen(false)}
              onMouseEnter={() => setHelpOpen(true)} onClick={() => setHelpOpen(true)}
              onKeyDown={(event) => { if (event.key === 'Escape') setHelpOpen(false); }}>
              What does Verified mean?
            </button>
            {helpOpen && <p role="tooltip" id="verified-help">Verified means your browser matched the revealed questions and answer key to the fingerprint recorded on Stellar before play.</p>}
          </div>
          <div className="row-between">
            <div className="row">
              {verification?.verified ? (
                <ShieldCheck size={20} strokeWidth={1.9} color="#15803d" aria-hidden="true" />
              ) : (
                <ShieldAlert size={20} strokeWidth={1.9} color="#b45309" aria-hidden="true" />
              )}
              <h2 style={{ margin: 0, fontSize: '1.15rem' }}>
                Browser Commitment Verification (Commit-Reveal)
              </h2>
            </div>

            {result.reveal && (
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                disabled={verifying}
                onClick={() => void runBrowserVerification(result.reveal!)}
              >
                {verifying ? <Loader2 size={14} className="spin" /> : <RefreshCw size={14} />}
                <span>Re-verify On-Chain</span>
              </button>
            )}
          </div>

          {!result.reveal ? (
            <div className="alert alert-warning">
              <Loader2 size={18} className="spin" style={{ flexShrink: 0 }} />
              <div>
                <strong>
                  {result.settlementStatus === 'expired'
                    ? 'Round expired before resolve.'
                    : 'Waiting for on-chain resolve confirmation...'}
                </strong>{' '}
                The backend withholds the answer key and secret salt until{' '}
                <code>resolve(round_id, score)</code> is confirmed on Stellar Testnet.
                {pollingError && <div className="row" role="status">
                  {pollingError}
                  <button className="btn btn-secondary" onClick={() => {
                    setPollingError(null);
                    setRevealAttempt((count) => count + 1);
                  }}>Retry reveal</button>
                </div>}
              </div>
            </div>
          ) : verifying ? (
            <div className="alert alert-info">
              <Loader2 size={18} className="spin" style={{ flexShrink: 0 }} />
              <span>
                Recomputing <code>SHA-256(UTF-8(canonical_json))</code> in your browser and
                fetching <code>get_commitment({result.roundId})</code> from Stellar Testnet...
              </span>
            </div>
          ) : verifyError ? (
            <div className="alert alert-error">
              <AlertCircle size={18} style={{ flexShrink: 0 }} />
              <span>Verification check failed: {verifyError}</span>
            </div>
          ) : verification ? (
            <>
              <div className={`alert ${verification.verified ? 'alert-success' : 'alert-error'}`}>
                {verification.verified ? (
                  <CheckCircle2 size={18} style={{ flexShrink: 0, marginTop: 2 }} />
                ) : (
                  <AlertCircle size={18} style={{ flexShrink: 0, marginTop: 2 }} />
                )}
                <span>
                  <strong>{verification.verified ? 'VERIFIED:' : 'MISMATCH:'}</strong>{' '}
                  {verification.reason}
                </span>
              </div>

              <div className="grid-2" style={{ fontSize: '0.82rem' }}>
                <div className="card-subtle">
                  <div className="stat-label">Browser Recomputed SHA-256</div>
                  <div className="mono" style={{ marginTop: 6 }}>
                    {verification.computedHash}
                  </div>
                </div>
                <div className="card-subtle">
                  <div className="stat-label">On-Chain get_commitment({result.roundId})</div>
                  <div className="mono" style={{ marginTop: 6 }}>
                    {verification.onChainHash ?? 'Not found on-chain'}
                  </div>
                </div>
              </div>

              <button
                type="button"
                className="btn btn-secondary btn-sm"
                style={{ alignSelf: 'flex-start' }}
                onClick={() => setShowRevealDetails((v) => !v)}
              >
                {showRevealDetails ? <ChevronUp size={15} /> : <ChevronDown size={15} />}
                <span>
                  {showRevealDetails ? 'Hide Revealed Salt & Canonical JSON' : 'Inspect Revealed Salt & Canonical JSON'}
                </span>
              </button>

              {showRevealDetails && (
                <div className="stack" style={{ gap: '0.7rem' }}>
                  <div>
                    <div className="stat-label" style={{ marginBottom: 4 }}>
                      Revealed 32-Byte Secret Salt (Hex)
                    </div>
                    <pre className="code-block">{result.reveal.salt}</pre>
                  </div>
                  <div>
                    <div className="stat-label" style={{ marginBottom: 4 }}>
                      Exact v1 Canonical JSON Hashed On-Chain
                    </div>
                    <pre className="code-block">{result.reveal.canonicalJson}</pre>
                  </div>
                </div>
              )}
            </>
          ) : null}
        </section>
      )}

      {/* Question-by-question answer breakdown (only shown once revealed or in Practice) */}
      {revealedAnswers && (
        <section className="card stack">
          <h3 style={{ margin: 0 }}>Answer Breakdown</h3>
          <div className="stack" style={{ gap: '0.7rem' }}>
            {result.questions.map((q, idx) => {
              const playerPick = result.playerAnswers[idx];
              const correctIdx = revealedAnswers[idx]!;
              const isCorrect = playerPick === correctIdx;
              return (
                <div key={q.id} className="card-subtle stack" style={{ gap: '0.35rem' }}>
                  <div className="row-between">
                    <strong>
                      {idx + 1}. {q.prompt}
                    </strong>
                    <span className={`badge ${isCorrect ? 'badge-success' : 'badge-danger'}`}>
                      {isCorrect ? 'Correct' : 'Incorrect'}
                    </span>
                  </div>
                  <div className="muted" style={{ fontSize: '0.86rem' }}>
                    Your answer:{' '}
                    <strong>
                      {playerPick !== null && playerPick !== undefined && q.options[playerPick]
                        ? q.options[playerPick]
                        : 'Unanswered'}
                    </strong>{' '}
                    · Correct answer: <strong>{q.options[correctIdx]}</strong>
                  </div>
                </div>
              );
            })}
          </div>
        </section>
      )}

      <ShareModal
        open={shareOpen}
        mode={result.mode}
        roundId={result.roundId}
        category={result.category}
        score={result.score}
        total={result.total}
        stakeStroops={result.stakeStroops}
        payoutStroops={result.payoutStroops}
        commitmentHash={result.commitmentHash}
        commitmentVerified={verification?.verified}
        resolveTxHash={result.resolveTxHash}
        onClose={() => setShareOpen(false)}
      />
    </div>
  );
}
