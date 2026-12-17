import {
  AlertCircle,
  BookOpen,
  Calendar,
  Clock,
  ExternalLink,
  Loader2,
  Play,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  Trophy,
  Wallet,
} from 'lucide-react';
import { useEffect, useState } from 'react';
import {
  CATEGORIES,
  fetchDailyChallenge,
  type Category,
  type DailyLeaderboardEntry,
  type RoundCategory,
} from '../lib/api';
import {
  explorerContractUrl,
  formatXlm,
  getTimeoutState,
  shortAddress,
  type OnChainRound,
  type TokenAccounting,
  type TokenConfig,
} from '../lib/questarContract';

interface HomeProps {
  contractId: string;
  walletAddress: string | null;
  accounting: TokenAccounting | null;
  tokenConfig: TokenConfig | null;
  owedStroops: bigint;
  activeRound: OnChainRound | null;
  loadingChain: boolean;
  chainError: string | null;
  actionBusy: boolean;
  actionError: string | null;
  onRefreshChain: () => void;
  onOpenStakeModal: (category: RoundCategory) => void;
  onStartPractice: (category: Category) => Promise<void>;
  onResumeRound: (roundId: string, category: RoundCategory) => Promise<void>;
  onWithdraw: () => Promise<void>;
  onClaimTimeout: (roundId: string) => Promise<void>;
  onNavigateLeaderboard: () => void;
}

export function Home({
  contractId,
  walletAddress,
  accounting,
  tokenConfig,
  owedStroops,
  activeRound,
  loadingChain,
  chainError,
  actionBusy,
  actionError,
  onRefreshChain,
  onOpenStakeModal,
  onStartPractice,
  onResumeRound,
  onWithdraw,
  onClaimTimeout,
  onNavigateLeaderboard,
}: HomeProps) {
  const [stakeCategory, setStakeCategory] = useState<Category>('Mathematics');
  const [practiceCategory, setPracticeCategory] = useState<Category>('General Knowledge');
  const [practiceLoading, setPracticeLoading] = useState(false);
  const [practiceError, setPracticeError] = useState<string | null>(null);
  const [dailyDate, setDailyDate] = useState<string | null>(null);
  const [dailyTop, setDailyTop] = useState<DailyLeaderboardEntry[]>([]);
  const [dailyError, setDailyError] = useState<string | null>(null);
  const [nowSec, setNowSec] = useState(() => Math.floor(Date.now() / 1000));

  useEffect(() => {
    const timer = setInterval(() => setNowSec(Math.floor(Date.now() / 1000)), 1000);
    return () => clearInterval(timer);
  }, []);

  useEffect(() => {
    let active = true;
    fetchDailyChallenge()
      .then((res) => {
        if (!active) return;
        setDailyDate(res.dateUtc);
        setDailyTop(res.entries.slice(0, 5));
        setDailyError(null);
      })
      .catch((err) => {
        if (!active) return;
        setDailyError(err instanceof Error ? err.message : String(err));
      });
    return () => {
      active = false;
    };
  }, []);

  async function handlePractice() {
    setPracticeError(null);
    setPracticeLoading(true);
    try {
      await onStartPractice(practiceCategory);
    } catch (err) {
      setPracticeError(err instanceof Error ? err.message : String(err));
    } finally {
      setPracticeLoading(false);
    }
  }

  const timeoutState = activeRound ? getTimeoutState(activeRound, nowSec) : null;

  return (
    <div className="stack" style={{ gap: '1.35rem' }}>
      <section className="hero stack" style={{ gap: '0.9rem' }}>
        <div className="row-between">
          <div>
            <h1>Questar — Stake. Play. Win.</h1>
            <p>
              Stake native <strong>XLM</strong> on Stellar Testnet, answer 10 timed trivia
              questions backed by an on-chain SHA-256 commitment, and claim up to{' '}
              <strong>2.0x</strong> directly from the Soroban smart contract.
            </p>
          </div>
          <a
            href={explorerContractUrl(contractId)}
            target="_blank"
            rel="noreferrer"
            className="btn btn-secondary btn-sm"
          >
            <span>Contract on Stellar Expert</span>
            <ExternalLink size={14} />
          </a>
        </div>

        <div className="grid-3">
          <div className="card-subtle">
            <div className="stat-label">House Pool (Free XLM)</div>
            <div className="stat-value">
              {loadingChain && !accounting
                ? 'Loading...'
                : accounting
                  ? `${formatXlm(accounting.pool)} XLM`
                  : 'Unavailable'}
            </div>
          </div>
          <div className="card-subtle">
            <div className="stat-label">Locked 2.0x Reserves</div>
            <div className="stat-value">
              {loadingChain && !accounting
                ? 'Loading...'
                : accounting
                  ? `${formatXlm(accounting.locked)} XLM`
                  : 'Unavailable'}
            </div>
          </div>
          <div className="card-subtle">
            <div className="stat-label">Stake Limits (XLM Only)</div>
            <div className="stat-value">
              {tokenConfig
                ? `${formatXlm(tokenConfig.minStake)} – ${formatXlm(tokenConfig.maxStake)} XLM`
                : '1 – 10 XLM'}
            </div>
          </div>
        </div>

        {chainError && (
          <div className="alert alert-error">
            <AlertCircle size={18} style={{ flexShrink: 0, marginTop: 2 }} />
            <div className="row-between" style={{ width: '100%' }}>
              <span>Could not load live contract state: {chainError}</span>
              <button type="button" className="btn btn-secondary btn-sm" onClick={onRefreshChain}>
                <RefreshCw size={14} />
                <span>Retry</span>
              </button>
            </div>
          </div>
        )}
      </section>

      {actionError && (
        <div className="alert alert-error">
          <AlertCircle size={18} style={{ flexShrink: 0, marginTop: 2 }} />
          <span>{actionError}</span>
        </div>
      )}

      {walletAddress && owedStroops > 0n && (
        <section className="card" style={{ borderColor: 'rgba(34, 197, 94, 0.45)' }}>
          <div className="row-between">
            <div>
              <div className="badge badge-success">Withdrawable Payout Ready</div>
              <h3 style={{ margin: '0.45rem 0 0.2rem' }}>
                You have {formatXlm(owedStroops)} XLM ready to withdraw
              </h3>
              <p className="muted" style={{ margin: 0, fontSize: '0.88rem' }}>
                Payouts are held in the non-custodial Soroban contract until you sign{' '}
                <code>withdraw</code>.
              </p>
            </div>
            <button
              type="button"
              className="btn btn-success"
              disabled={actionBusy}
              onClick={() => void onWithdraw()}
            >
              {actionBusy ? <Loader2 size={16} className="spin" /> : <Wallet size={16} />}
              <span>Withdraw {formatXlm(owedStroops)} XLM</span>
            </button>
          </div>
        </section>
      )}

      {walletAddress && activeRound && activeRound.status === 'Open' && timeoutState && (
        <section className="card" style={{ borderColor: 'rgba(245, 158, 11, 0.45)' }}>
          <div className="row-between">
            <div className="stack" style={{ gap: '0.25rem' }}>
              <div className="row">
                <span className="badge badge-warning">Open Round #{activeRound.id}</span>
                <span className="muted" style={{ fontSize: '0.86rem' }}>
                  Staked: {formatXlm(activeRound.stake)} XLM · Max payout:{' '}
                  {formatXlm(activeRound.maxPayout)} XLM
                </span>
              </div>
              <div className="row muted" style={{ fontSize: '0.86rem' }}>
                <Clock size={14} />
                <span>{timeoutState.label}</span>
              </div>
            </div>
            <div className="row">
              {!timeoutState.eligible && (
                <button
                  type="button"
                  className="btn btn-primary btn-sm"
                  disabled={actionBusy}
                  onClick={() => void onResumeRound(activeRound.id, stakeCategory)}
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
                <span>Claim 100% Timeout Refund</span>
              </button>
            </div>
          </div>
        </section>
      )}

      {/* Primary Modes: Stake & Win and Practice first */}
      <section className="grid-2">
        <div className="card stack" style={{ justifyContent: 'space-between' }}>
          <div className="stack" style={{ gap: '0.75rem' }}>
            <div className="row-between">
              <span className="badge badge-accent">On-Chain · XLM Only</span>
              <Sparkles size={18} color="#38bdf8" />
            </div>
            <div>
              <h2 style={{ margin: '0 0 0.35rem' }}>Stake &amp; Win</h2>
              <p className="muted" style={{ margin: 0, fontSize: '0.9rem', lineHeight: 1.5 }}>
                Stake 1–10 XLM via Stellar Wallets Kit (including Varial / Freighter). The verifier
                commits your round hash on-chain before serving 10 questions.
              </p>
            </div>
            <div className="grid-2" style={{ gap: '0.45rem' }}>
              {CATEGORIES.map((cat) => (
                <button
                  key={cat}
                  type="button"
                  className={`category-chip ${stakeCategory === cat ? 'selected' : ''}`}
                  onClick={() => setStakeCategory(cat)}
                >
                  {cat}
                </button>
              ))}
            </div>
          </div>

          <button
            type="button"
            className="btn btn-primary"
            onClick={() => onOpenStakeModal(stakeCategory)}
          >
            <Play size={16} />
            <span>Stake XLM ({stakeCategory})</span>
          </button>
        </div>

        <div className="card stack" style={{ justifyContent: 'space-between' }}>
          <div className="stack" style={{ gap: '0.75rem' }}>
            <div className="row-between">
              <span className="badge badge-success">Free · No Wallet Popups</span>
              <BookOpen size={18} color="#22c55e" />
            </div>
            <div>
              <h2 style={{ margin: '0 0 0.35rem' }}>Practice Mode</h2>
              <p className="muted" style={{ margin: 0, fontSize: '0.9rem', lineHeight: 1.5 }}>
                Test your knowledge across 10 server-scored trivia questions with zero wallet
                signatures or XLM required.
              </p>
            </div>
            <div className="grid-2" style={{ gap: '0.45rem' }}>
              {CATEGORIES.map((cat) => (
                <button
                  key={cat}
                  type="button"
                  className={`category-chip ${practiceCategory === cat ? 'selected' : ''}`}
                  onClick={() => setPracticeCategory(cat)}
                >
                  {cat}
                </button>
              ))}
            </div>
            {practiceError && (
              <div className="alert alert-error" style={{ padding: '0.65rem 0.8rem' }}>
                <AlertCircle size={16} style={{ flexShrink: 0 }} />
                <span>{practiceError}</span>
              </div>
            )}
          </div>

          <button
            type="button"
            className="btn btn-secondary"
            disabled={practiceLoading}
            onClick={() => void handlePractice()}
          >
            {practiceLoading ? <Loader2 size={16} className="spin" /> : <Play size={16} />}
            <span>{practiceLoading ? 'Loading Questions...' : `Play Practice (${practiceCategory})`}</span>
          </button>
        </div>
      </section>

      {/* Daily Challenge & Payout Table */}
      <section className="grid-2">
        <div className="card stack">
          <div className="row-between">
            <div className="row">
              <Calendar size={18} color="#38bdf8" />
              <h2 style={{ margin: 0, fontSize: '1.15rem' }}>Daily Challenge</h2>
            </div>
            {dailyDate && <span className="badge">{dailyDate} UTC</span>}
          </div>
          <p className="muted" style={{ margin: 0, fontSize: '0.9rem', lineHeight: 1.5 }}>
            Every player receives the same synchronized set of 10 daily questions. Stake XLM to
            compete on today&apos;s global leaderboard and win up to 2.0x.
          </p>

          {dailyError ? (
            <div className="muted" style={{ fontSize: '0.86rem' }}>
              Daily leaderboard unavailable: {dailyError}
            </div>
          ) : dailyTop.length > 0 ? (
            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>#</th>
                    <th>Player</th>
                    <th>Score</th>
                    <th>Payout</th>
                  </tr>
                </thead>
                <tbody>
                  {dailyTop.map((row) => (
                    <tr key={`${row.player}-${row.roundId}`}>
                      <td>{row.rank}</td>
                      <td className="mono">{shortAddress(row.player)}</td>
                      <td>{row.score}/10</td>
                      <td>{formatXlm(row.payoutStroops)} XLM</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <div className="card-subtle muted" style={{ fontSize: '0.86rem' }}>
              No daily submissions recorded yet today. Be the first on today&apos;s board!
            </div>
          )}

          <div className="row-between">
            <button
              type="button"
              className="btn btn-primary btn-sm"
              onClick={() => onOpenStakeModal('daily')}
            >
              <Play size={14} />
              <span>Play Daily Challenge (XLM)</span>
            </button>
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={onNavigateLeaderboard}
            >
              <Trophy size={14} />
              <span>Full Leaderboard</span>
            </button>
          </div>
        </div>

        <div className="card stack">
          <div className="row">
            <ShieldCheck size={18} color="#22c55e" />
            <h2 style={{ margin: 0, fontSize: '1.15rem' }}>Payout Multipliers &amp; Guarantees</h2>
          </div>
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Score</th>
                  <th>Multiplier</th>
                  <th>Example (2 XLM)</th>
                </tr>
              </thead>
              <tbody>
                <tr>
                  <td><strong>10 / 10</strong></td>
                  <td><span className="badge badge-success">2.0x</span></td>
                  <td>4.0 XLM (+100%)</td>
                </tr>
                <tr>
                  <td><strong>8 – 9 / 10</strong></td>
                  <td><span className="badge badge-accent">1.5x</span></td>
                  <td>3.0 XLM (+50%)</td>
                </tr>
                <tr>
                  <td><strong>7 / 10</strong></td>
                  <td><span className="badge">1.2x</span></td>
                  <td>2.4 XLM (+20%)</td>
                </tr>
                <tr>
                  <td><strong>0 – 6 / 10</strong></td>
                  <td><span className="badge badge-danger">0.0x</span></td>
                  <td>0 XLM (stays in house pool)</td>
                </tr>
              </tbody>
            </table>
          </div>
          <p className="muted" style={{ margin: 0, fontSize: '0.84rem', lineHeight: 1.5 }}>
            Every stake reserves its full <code>2.0x</code> max payout on-chain immediately. Answer
            keys stay on the server until on-chain <code>resolve</code> confirms, after which your
            browser verifies <code>SHA-256(canonical_json) == get_commitment(round_id)</code>.
          </p>
        </div>
      </section>
    </div>
  );
}
