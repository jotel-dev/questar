import {
  AlertCircle,
  CheckCircle2,
  Clock,
  ExternalLink,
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
  computeTotalWonStroops,
  explorerTxUrl,
  formatXlm,
  getTimeoutState,
  questarContract,
  shortAddress,
  type OnChainRound,
} from '../lib/questarContract';

interface ProfileProps {
  walletAddress: string | null;
  owedStroops: bigint;
  activeRound: OnChainRound | null;
  actionBusy: boolean;
  actionError: string | null;
  lastActionTx: { label: string; txHash: string } | null;
  onConnectWallet: () => void;
  onWithdraw: () => Promise<void>;
  onClaimTimeout: (roundId: string) => Promise<void>;
  onResumeRound: (roundId: string, category: RoundCategory) => Promise<void>;
  onInspectRoundReveal: (round: ProfileRoundSummary) => void;
  onRefreshChain: () => void;
}

export function recentStats(rounds: Pick<ProfileRoundSummary, 'score' | 'stakeStroops' | 'payoutStroops' | 'status'>[]) {
  const settled = rounds.filter((round) => round.status === 'resolved');
  const wins = settled.filter((round) => BigInt(round.payoutStroops ?? '0') > 0n).length;
  const scores = settled.flatMap((round) => round.score === null ? [] : [round.score]);
  return {
    'Win rate': settled.length ? `${Math.round(100 * wins / settled.length)}%` : '—',
    'Best score': scores.length ? `${Math.max(...scores)}/10` : '—',
    'Total staked': `${formatXlm(rounds.reduce((sum, round) => sum + BigInt(round.stakeStroops), 0n), 7)} XLM`,
    'Total won': `${formatXlm(computeTotalWonStroops(rounds), 7)} XLM`,
  };
}

export function Profile({
  walletAddress,
  owedStroops,
  activeRound,
  actionBusy,
  actionError,
  lastActionTx,
  onConnectWallet,
  onWithdraw,
  onClaimTimeout,
  onResumeRound,
  onInspectRoundReveal,
  onRefreshChain,
}: ProfileProps) {
  const [profile, setProfile] = useState<PlayerProfileResponse | null>(null);
  const [xlmBalance, setXlmBalance] = useState<bigint | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [nowSec, setNowSec] = useState(() => Math.floor(Date.now() / 1000));

  useEffect(() => {
    const timer = setInterval(() => setNowSec(Math.floor(Date.now() / 1000)), 1000);
    return () => clearInterval(timer);
  }, []);

  async function loadProfileData(address: string) {
    setLoading(true);
    setError(null);
    try {
      const [prof, bal] = await Promise.all([
        fetchProfile(address),
        questarContract.getXlmBalance(address).catch(() => null),
      ]);
      setProfile(prof);
      setXlmBalance(bal);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    if (!walletAddress) return;
    let cancelled = false;
    Promise.all([
      fetchProfile(walletAddress),
      questarContract.getXlmBalance(walletAddress).catch(() => null),
    ])
      .then(([prof, bal]) => {
        if (cancelled) return;
        setError(null);
        setProfile(prof);
        setXlmBalance(bal);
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
  }, [walletAddress, owedStroops, activeRound?.id, activeRound?.status]);

  if (!walletAddress) {
    return (
      <div className="card landing-connect-card">
        <img src="/assets/logo-wordmark.png" alt="Questar" />
        <h2 style={{ margin: 0 }}>Connect Your Stellar Testnet Wallet</h2>
        <p className="muted" style={{ margin: 0, maxWidth: '46ch', lineHeight: 1.55 }}>
          Connect via Stellar Wallets Kit (Varial / Freighter &amp; more) to view your XLM balance,
          withdraw contract payouts, recover timed-out stakes, and verify round commitments.
        </p>
        <button type="button" className="btn btn-primary" onClick={onConnectWallet}>
          <Wallet size={16} strokeWidth={1.9} aria-hidden="true" />
          <span>Connect Wallet</span>
        </button>
      </div>
    );
  }

  const timeoutState = activeRound ? getTimeoutState(activeRound, nowSec) : null;
  const totalWonStroops = profile
    ? computeTotalWonStroops(profile.rounds, profile.stats.totalWonStroops)
    : 0n;
  const resolvedRoundsCount = profile
    ? Math.max(
        profile.stats.resolvedRounds,
        profile.rounds.filter((r) => r.status === 'resolved').length,
      )
    : 0;

  return (
    <div className="stack" style={{ maxWidth: 960, margin: '0 auto', gap: '1.25rem' }}>
      <div className="row-between">
        <div>
          <h1 style={{ margin: 0, fontSize: '1.45rem' }}>Player Profile</h1>
          <div className="mono muted" style={{ fontSize: '0.84rem', marginTop: 4 }}>
            {walletAddress}
          </div>
        </div>
        <button
          type="button"
          className="btn btn-secondary btn-sm"
          disabled={loading}
          onClick={() => {
            onRefreshChain();
            void loadProfileData(walletAddress);
          }}
        >
          <RefreshCw size={14} className={loading ? 'spin' : ''} />
          <span>Refresh</span>
        </button>
      </div>

      {actionError && (
        <div className="alert alert-error">
          <AlertCircle size={18} style={{ flexShrink: 0, marginTop: 2 }} />
          <span>{actionError}</span>
        </div>
      )}

      {lastActionTx && (
        <div className="alert alert-success">
          <CheckCircle2 size={18} style={{ flexShrink: 0 }} />
          <span>
            {lastActionTx.label} confirmed!{' '}
            <a href={explorerTxUrl(lastActionTx.txHash)} target="_blank" rel="noreferrer">
              View transaction <ExternalLink size={12} />
            </a>
          </span>
        </div>
      )}

      <div className="grid-4">
        <div className="card">
          <div className="stat-label">Wallet XLM Balance</div>
          <div className="stat-value">
            {xlmBalance !== null ? `${formatXlm(xlmBalance)} XLM` : '—'}
          </div>
        </div>
        <div className="card">
          <div className="stat-label">Withdrawable Owed</div>
          <div className="stat-value">{formatXlm(owedStroops)} XLM</div>
        </div>
        <div className="card">
          <div className="stat-label">Resolved Rounds</div>
          <div className="stat-value">{resolvedRoundsCount}</div>
        </div>
        <div className="card">
          <div className="stat-label">Total Won</div>
          <div className="stat-value">{formatXlm(totalWonStroops)} XLM</div>
        </div>
      </div>

      {profile && <section className="card stack">
        <h2>Recent round stats</h2>
        <p className="muted">Based on the {profile.rounds.length} rounds in your history. Win rate and best score use settled rounds.</p>
        <div className="grid-4">
          {Object.entries(recentStats(profile.rounds)).map(([label, value]) =>
            <div key={label}><div className="stat-label">{label}</div><strong>{value}</strong></div>)}
        </div>
      </section>}

      {/* Withdraw Payouts Card */}
      <section className="card row-between">
        <div>
          <h2 style={{ margin: '0 0 0.25rem', fontSize: '1.1rem' }}>Non-Custodial Withdrawals</h2>
          <p className="muted" style={{ margin: 0, fontSize: '0.88rem' }}>
            {owedStroops > 0n
              ? `${formatXlm(owedStroops)} XLM is credited to ${shortAddress(walletAddress)} on-chain.`
              : 'No pending XLM payouts to withdraw right now.'}
          </p>
        </div>
        <button
          type="button"
          className="btn btn-success"
          disabled={actionBusy || owedStroops <= 0n}
          onClick={() => void onWithdraw()}
        >
          {actionBusy ? <Loader2 size={16} className="spin" /> : <Wallet size={16} />}
          <span>Withdraw {formatXlm(owedStroops)} XLM</span>
        </button>
      </section>

      {/* Active Round & 7,200s Timeout Recovery Card */}
      <section className="card stack">
        <div className="row-between">
          <div className="row">
            <Clock size={18} strokeWidth={1.9} color="#b45309" aria-hidden="true" />
            <h2 style={{ margin: 0, fontSize: '1.1rem' }}>Active Round &amp; Timeout Refund</h2>
          </div>
          {activeRound && <span className="badge badge-warning">Round #{activeRound.id}</span>}
        </div>

        {activeRound && activeRound.status === 'Open' && timeoutState ? (
          <>
            <div className="grid-3">
              <div className="card-subtle">
                <div className="stat-label">Staked Amount</div>
                <div className="stat-value">{formatXlm(activeRound.stake)} XLM</div>
              </div>
              <div className="card-subtle">
                <div className="stat-label">2.0x Locked Reserve</div>
                <div className="stat-value">{formatXlm(activeRound.maxPayout)} XLM</div>
              </div>
              <div className="card-subtle">
                <div className="stat-label">Timeout Status (7,200s)</div>
                <div style={{ marginTop: 6, fontWeight: 600, fontSize: '0.92rem' }}>
                  {timeoutState.label}
                </div>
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
                  {actionBusy ? <Loader2 size={14} className="spin" /> : <Play size={14} />}
                  <span>Resume Round #{activeRound.id}</span>
                </button>
              )}
              <button
                type="button"
                className="btn btn-warning btn-sm"
                disabled={actionBusy || !timeoutState.eligible}
                onClick={() => void onClaimTimeout(activeRound.id)}
              >
                {actionBusy ? <Loader2 size={14} className="spin" /> : <ShieldCheck size={14} />}
                <span>
                  {timeoutState.eligible
                    ? `Claim 100% Refund (${formatXlm(activeRound.stake)} XLM)`
                    : 'Claim Timeout Refund (Locked Until 2h)'}
                </span>
              </button>
            </div>
          </>
        ) : (
          <p className="muted" style={{ margin: 0, fontSize: '0.88rem' }}>
            You have no open staked round on-chain. If a staked round ever stays unresolved for
            7,200 seconds (2 hours), the <strong>Claim Timeout Refund</strong> button unlocks here
            so you can reclaim 100% of your XLM stake directly from the contract without backend
            help.
          </p>
        )}
      </section>

      {/* Round History */}
      <section className="card stack">
        <h2 style={{ margin: 0, fontSize: '1.1rem' }}>Round History</h2>
        {error && (
          <div className="alert alert-error">
            <AlertCircle size={18} style={{ flexShrink: 0 }} />
            <span>{error}</span>
          </div>
        )}
        {loading && !profile ? (
          <div className="row muted">
            <Loader2 size={18} className="spin" />
            <span>Loading round history...</span>
          </div>
        ) : !profile || profile.rounds.length === 0 ? (
          <p className="muted" style={{ margin: 0 }}>
            No rounds recorded yet for this address on the connected API.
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
                  <th>Stake → Payout</th>
                  <th>Proof</th>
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
                    <td>{r.score !== null ? `${r.score}/10` : '—'}</td>
                    <td>
                      {formatXlm(r.stakeStroops)} →{' '}
                      {r.payoutStroops ? formatXlm(r.payoutStroops) : '0'} XLM
                    </td>
                    <td>
                      {r.reveal ? (
                        <button
                          type="button"
                          className="btn btn-secondary btn-sm"
                          onClick={() => onInspectRoundReveal(r)}
                        >
                          <ShieldCheck size={14} />
                          <span>Verify Reveal</span>
                        </button>
                      ) : r.commitTxHash ? (
                        <a href={explorerTxUrl(r.commitTxHash)} target="_blank" rel="noreferrer">
                          commit tx <ExternalLink size={12} />
                        </a>
                      ) : (
                        <span className="muted">—</span>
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
