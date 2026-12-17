import {
  AlertCircle,
  Clock,
  ExternalLink,
  History as HistoryIcon,
  Loader2,
  Play,
  RefreshCw,
  ShieldCheck,
  Wallet,
} from 'lucide-react';
import { useEffect, useState } from 'react';
import {
  fetchProfile,
  type PlayerProfileResponse,
  type ProfileRoundSummary,
  type RoundCategory,
} from '../lib/api';
import {
  explorerTxUrl,
  formatXlm,
  getTimeoutState,
  type OnChainRound,
} from '../lib/questarContract';

interface HistoryProps {
  walletAddress: string | null;
  activeRound: OnChainRound | null;
  actionBusy: boolean;
  onConnectWallet: () => void;
  onResumeRound: (roundId: string, category: RoundCategory) => Promise<void>;
  onClaimTimeout: (roundId: string) => Promise<void>;
  onInspectRoundReveal: (round: ProfileRoundSummary) => void;
  onRefreshChain: () => void;
}

export function History({
  walletAddress,
  activeRound,
  actionBusy,
  onConnectWallet,
  onResumeRound,
  onClaimTimeout,
  onInspectRoundReveal,
  onRefreshChain,
}: HistoryProps) {
  const [profile, setProfile] = useState<PlayerProfileResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [nowSec, setNowSec] = useState(() => Math.floor(Date.now() / 1000));

  useEffect(() => {
    const timer = setInterval(() => setNowSec(Math.floor(Date.now() / 1000)), 1000);
    return () => clearInterval(timer);
  }, []);

  async function reload(addr: string) {
    setLoading(true);
    setError(null);
    try {
      const prof = await fetchProfile(addr);
      setProfile(prof);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    if (!walletAddress) return;
    let cancelled = false;
    fetchProfile(walletAddress)
      .then((prof) => {
        if (cancelled) return;
        setError(null);
        setProfile(prof);
      })
      .catch((err) => {
        if (!cancelled) setError(err instanceof Error ? err.message : String(err));
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [walletAddress, activeRound?.id, activeRound?.status]);

  if (!walletAddress) {
    return (
      <div className="card landing-connect-card">
        <img src="/assets/logo-wordmark.png" alt="Questar" />
        <h2 style={{ margin: 0 }}>Round History &amp; Commit-Reveal Verification</h2>
        <p className="muted" style={{ margin: 0, maxWidth: '46ch', lineHeight: 1.55 }}>
          Connect your Stellar Testnet wallet to view every XLM round you have played, inspect
          on-chain transactions, and verify each round&apos;s SHA-256 reveal hash in your browser.
        </p>
        <button type="button" className="btn btn-primary" onClick={onConnectWallet}>
          <Wallet size={16} strokeWidth={1.9} aria-hidden="true" />
          <span>Connect Wallet</span>
        </button>
      </div>
    );
  }

  const timeoutState = activeRound ? getTimeoutState(activeRound, nowSec) : null;

  return (
    <div className="stack" style={{ maxWidth: 980, margin: '0 auto', gap: '1.2rem' }}>
      <div className="row-between">
        <div className="row">
          <HistoryIcon size={21} strokeWidth={2} color="#0b2db8" aria-hidden="true" />
          <h1 style={{ margin: 0, fontSize: '1.45rem' }}>Round History</h1>
        </div>
        <button
          type="button"
          className="btn btn-secondary btn-sm"
          disabled={loading}
          onClick={() => {
            onRefreshChain();
            void reload(walletAddress);
          }}
        >
          <RefreshCw size={14} className={loading ? 'spin' : ''} aria-hidden="true" />
          <span>Refresh</span>
        </button>
      </div>

      {activeRound && activeRound.status === 'Open' && timeoutState && (
        <section className="card" style={{ borderColor: 'var(--warning-border)' }}>
          <div className="row-between">
            <div className="stack" style={{ gap: '0.25rem' }}>
              <div className="row">
                <span className="badge badge-warning">Open Round #{activeRound.id}</span>
                <span className="muted" style={{ fontSize: '0.86rem' }}>
                  Staked: {formatXlm(activeRound.stake)} XLM
                </span>
              </div>
              <div className="row muted" style={{ fontSize: '0.85rem' }}>
                <Clock size={14} strokeWidth={1.9} aria-hidden="true" />
                <span>{timeoutState.label}</span>
              </div>
            </div>
            <div className="row">
              {!timeoutState.eligible && (
                <button
                  type="button"
                  className="btn btn-primary btn-sm"
                  disabled={actionBusy}
                  onClick={() => void onResumeRound(activeRound.id, 'General Knowledge')}
                >
                  <Play size={14} strokeWidth={2} aria-hidden="true" />
                  <span>Resume Round</span>
                </button>
              )}
              <button
                type="button"
                className="btn btn-warning btn-sm"
                disabled={actionBusy || !timeoutState.eligible}
                onClick={() => void onClaimTimeout(activeRound.id)}
              >
                <ShieldCheck size={14} strokeWidth={2} aria-hidden="true" />
                <span>Claim 100% Timeout Refund</span>
              </button>
            </div>
          </div>
        </section>
      )}

      <section className="card stack">
        {error && (
          <div className="alert alert-error">
            <AlertCircle size={18} strokeWidth={1.9} style={{ flexShrink: 0 }} />
            <span>{error}</span>
          </div>
        )}

        {loading && !profile ? (
          <div className="row muted">
            <Loader2 size={18} className="spin" aria-hidden="true" />
            <span>Loading your rounds from API...</span>
          </div>
        ) : !profile || profile.rounds.length === 0 ? (
          <p className="muted" style={{ margin: 0 }}>
            No rounds recorded yet for <span className="mono">{walletAddress}</span> on this API.
          </p>
        ) : (
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Round</th>
                  <th>Category</th>
                  <th>Status</th>
                  <th>Score</th>
                  <th>Stake &rarr; Payout</th>
                  <th>On-Chain Tx</th>
                  <th>Reveal Proof</th>
                </tr>
              </thead>
              <tbody>
                {profile.rounds.map((r) => (
                  <tr key={r.roundId}>
                    <td><strong>#{r.roundId}</strong></td>
                    <td>{r.category}</td>
                    <td>
                      <span
                        className={`badge ${
                          r.status === 'resolved'
                            ? 'badge-success'
                            : r.status === 'expired'
                              ? 'badge-danger'
                              : 'badge-warning'
                        }`}
                      >
                        {r.status}
                      </span>
                    </td>
                    <td>{r.score !== null ? `${r.score}/10` : '--'}</td>
                    <td>
                      {formatXlm(r.stakeStroops)} &rarr;{' '}
                      {r.payoutStroops ? formatXlm(r.payoutStroops) : '0'} XLM
                    </td>
                    <td>
                      <div className="row" style={{ gap: '0.5rem' }}>
                        {r.commitTxHash && (
                          <a href={explorerTxUrl(r.commitTxHash)} target="_blank" rel="noreferrer">
                            commit <ExternalLink size={12} aria-hidden="true" />
                          </a>
                        )}
                        {r.resolveTxHash && (
                          <a href={explorerTxUrl(r.resolveTxHash)} target="_blank" rel="noreferrer">
                            resolve <ExternalLink size={12} aria-hidden="true" />
                          </a>
                        )}
                        {!r.commitTxHash && !r.resolveTxHash && <span className="muted">--</span>}
                      </div>
                    </td>
                    <td>
                      {r.reveal ? (
                        <button
                          type="button"
                          className="btn btn-outline btn-sm"
                          onClick={() => onInspectRoundReveal(r)}
                        >
                          <ShieldCheck size={14} strokeWidth={2} aria-hidden="true" />
                          <span>Verify Reveal</span>
                        </button>
                      ) : (
                        <span className="muted" style={{ fontSize: '0.82rem' }}>
                          {r.status === 'resolved' ? 'Unavailable' : 'Locked until resolved'}
                        </span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
