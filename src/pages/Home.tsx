import { StakePicker } from '../components/StakePicker';
import {
  AlertCircle,
  ArrowRight,
  Calendar,
  Clock,
  Coins,
  ExternalLink,
  GraduationCap,
  Info,
  Loader2,
  Lock,
  Play,
  RefreshCw,
  ShieldCheck,
  Timer,
  TrendingUp,
  Trophy,
  User,
  Wallet,
  Zap,
} from 'lucide-react';
import { useEffect, useState } from 'react';
import {
  CATEGORIES,
  fetchLeaderboard,
  type AllTimeLeaderboardEntry,
  type Category,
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
  stakeAmount: string;
  onStakeAmount: (amount: string) => void;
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
  stakeAmount,
  onStakeAmount,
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
  const [topPlayers, setTopPlayers] = useState<AllTimeLeaderboardEntry[] | null>(null);
  const [topLoading, setTopLoading] = useState(true);
  const [topError, setTopError] = useState<string | null>(null);
  const [nowSec, setNowSec] = useState(() => Math.floor(Date.now() / 1000));

  useEffect(() => {
    const timer = setInterval(() => setNowSec(Math.floor(Date.now() / 1000)), 1000);
    return () => clearInterval(timer);
  }, []);

  useEffect(() => {
    let cancelled = false;
    fetchLeaderboard('all')
      .then((res) => {
        if (cancelled) return;
        if (res.mode === 'all') {
          setTopPlayers(res.entries.slice(0, 5));
        }
        setTopError(null);
      })
      .catch((err) => {
        if (!cancelled) {
          setTopError(err instanceof Error ? err.message : String(err));
          setTopPlayers(null);
        }
      })
      .finally(() => {
        if (!cancelled) setTopLoading(false);
      });
    return () => {
      cancelled = true;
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
    <div className="stack" style={{ gap: '1.25rem' }}>
      {/* Hero Banner */}
      <section className="hero-card">
        <div className="hero-content">
          <div className="hero-chip">
            <Zap size={14} strokeWidth={2.2} aria-hidden="true" />
            <span>Skill-Based Trivia</span>
          </div>

          <h1 className="hero-title">
            Stake. Answer. <span className="hero-title-accent">Verify.</span>
          </h1>

          <p className="hero-copy">
            Answer 10 questions, earn up to 2.0x your XLM stake, and prove your knowledge on
            Stellar Testnet.
          </p>

          <div className="row">
            <button
              type="button"
              className="btn btn-primary"
              onClick={() => onOpenStakeModal(stakeCategory)}
            >
              <Play size={16} strokeWidth={2.2} aria-hidden="true" />
              <span>Start a Round</span>
              <ArrowRight size={16} strokeWidth={2.2} aria-hidden="true" />
            </button>
            <a
              href={explorerContractUrl(contractId)}
              target="_blank"
              rel="noreferrer"
              className="btn btn-secondary btn-sm"
            >
              <span>Inspect Contract</span>
              <ExternalLink size={14} strokeWidth={2} aria-hidden="true" />
            </a>
          </div>
        </div>

        <div className="hero-stake">
          <h2>Stake amount <small>(XLM)</small></h2>
          <StakePicker value={stakeAmount} onChange={onStakeAmount} />
        </div>
      </section>

      <section className="feature-cards" aria-label="How Questar rounds work">
        <article><Coins /><h2>Soroban payouts</h2><p>The contract reserves the maximum payout when you stake.</p></article>
        <article><Wallet /><h2>Wallet sign-in</h2><p>Sign a SEP-53 message to start a staked quiz.</p></article>
        <article><ShieldCheck /><h2>On-chain commitment</h2><p>Check the revealed questions and answer key against the original commitment.</p></article>
        <article><Timer /><h2>Timeout refund</h2><p>Recover your stake if the round is still open after two hours.</p></article>
      </section>

      {chainError && (
        <div className="alert alert-error">
          <AlertCircle size={18} strokeWidth={1.9} style={{ flexShrink: 0, marginTop: 2 }} />
          <div className="row-between" style={{ width: '100%' }}>
            <span>Could not load live contract stats from Stellar Testnet: {chainError}</span>
            <button type="button" className="btn btn-secondary btn-sm" onClick={onRefreshChain}>
              <RefreshCw size={14} strokeWidth={2} aria-hidden="true" />
              <span>Retry</span>
            </button>
          </div>
        </div>
      )}

      {/* Three Live Contract Stat Cards (XLM Only) */}
      <section className="stats-row" aria-label="Live contract statistics">
        <div className="stat-card">
          <div className="stat-card-left">
            <div className="stat-icon-circle" aria-hidden="true">
              <Coins size={21} strokeWidth={1.9} />
            </div>
            <div>
              <div className="stat-label">House Pool</div>
              <div className="stat-value">
                {loadingChain && !accounting
                  ? 'Loading...'
                  : accounting
                    ? `${formatXlm(accounting.pool)} XLM`
                    : 'Unavailable'}
              </div>
            </div>
          </div>
          <span
            className="stat-corner-icon"
            title="Live free XLM liquidity from get_accounting on Stellar Testnet"
            aria-label="Live contract liquidity"
          >
            <TrendingUp size={18} strokeWidth={2} aria-hidden="true" />
          </span>
        </div>

        <div className="stat-card">
          <div className="stat-card-left">
            <div className="stat-icon-circle" aria-hidden="true">
              <Lock size={20} strokeWidth={1.9} />
            </div>
            <div>
              <div className="stat-label">Locked Reserves</div>
              <div className="stat-value">
                {loadingChain && !accounting
                  ? 'Loading...'
                  : accounting
                    ? `${formatXlm(accounting.locked)} XLM`
                    : 'Unavailable'}
              </div>
            </div>
          </div>
          <span
            className="stat-corner-icon muted-icon"
            title="Each open round reserves its full 2.0x maximum XLM payout on-chain."
          >
            <Info size={17} strokeWidth={1.9} aria-hidden="true" />
          </span>
        </div>

        <div className="stat-card">
          <div className="stat-card-left">
            <div className="stat-icon-circle" aria-hidden="true">
              <Timer size={21} strokeWidth={1.9} />
            </div>
            <div>
              <div className="stat-label">Stake Limits (XLM Only)</div>
              <div className="stat-value">
                {loadingChain && !tokenConfig
                  ? 'Loading...'
                  : tokenConfig
                    ? `${formatXlm(tokenConfig.minStake)} – ${formatXlm(tokenConfig.maxStake)} XLM`
                    : 'Unavailable'}
              </div>
            </div>
          </div>
          <span
            className="stat-corner-icon muted-icon"
            title="Live per-round XLM stake bounds read from get_token_config on Stellar Testnet."
          >
            <Info size={17} strokeWidth={1.9} aria-hidden="true" />
          </span>
        </div>
      </section>

      {actionError && (
        <div className="alert alert-error">
          <AlertCircle size={18} strokeWidth={1.9} style={{ flexShrink: 0, marginTop: 2 }} />
          <span>{actionError}</span>
        </div>
      )}

      {/* Withdrawable Payout Banner */}
      {walletAddress && owedStroops > 0n && (
        <section className="card" style={{ borderColor: 'var(--success-border)' }}>
          <div className="row-between">
            <div>
              <span className="badge badge-success">Withdrawable Payout Ready</span>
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
              {actionBusy ? (
                <Loader2 size={16} className="spin" aria-hidden="true" />
              ) : (
                <Wallet size={16} strokeWidth={1.9} aria-hidden="true" />
              )}
              <span>Withdraw {formatXlm(owedStroops)} XLM</span>
            </button>
          </div>
        </section>
      )}

      {/* Active Open Round Recovery Banner */}
      {walletAddress && activeRound && activeRound.status === 'Open' && timeoutState && (
        <section className="card" style={{ borderColor: 'var(--warning-border)' }}>
          <div className="row-between">
            <div className="stack" style={{ gap: '0.25rem' }}>
              <div className="row">
                <span className="badge badge-warning">Open Round #{activeRound.id}</span>
                <span className="muted" style={{ fontSize: '0.86rem' }}>
                  Staked: {formatXlm(activeRound.stake)} XLM &middot; Max payout:{' '}
                  {formatXlm(activeRound.maxPayout)} XLM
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
                  onClick={() => void onResumeRound(activeRound.id, stakeCategory)}
                >
                  {actionBusy ? (
                    <Loader2 size={14} className="spin" aria-hidden="true" />
                  ) : (
                    <Play size={14} strokeWidth={2} aria-hidden="true" />
                  )}
                  <span>Resume Round #{activeRound.id}</span>
                </button>
              )}
              <button
                type="button"
                className="btn btn-warning btn-sm"
                disabled={actionBusy || !timeoutState.eligible}
                onClick={() => void onClaimTimeout(activeRound.id)}
              >
                {actionBusy ? (
                  <Loader2 size={14} className="spin" aria-hidden="true" />
                ) : (
                  <ShieldCheck size={14} strokeWidth={2} aria-hidden="true" />
                )}
                <span>Claim 100% Timeout Refund</span>
              </button>
            </div>
          </div>
        </section>
      )}

      {/* Lower Two-Card Split: Game Modes + Top Players */}
      <section className="dashboard-lower">
        <div className="card stack">
          <div className="row-between">
            <div className="row">
              <Zap size={19} strokeWidth={2.1} color="#0b2db8" aria-hidden="true" />
              <h2 style={{ margin: 0, fontSize: '1.15rem' }}>Game Modes</h2>
            </div>
            <button
              type="button"
              className="btn-link"
              onClick={() => onOpenStakeModal('daily')}
            >
              <Calendar size={14} strokeWidth={2} aria-hidden="true" />
              <span>Daily Challenge</span>
              <ArrowRight size={14} strokeWidth={2} aria-hidden="true" />
            </button>
          </div>

          <div className="grid-2">
            {/* Stake & Win */}
            <div className="mode-tile">
              <div className="stack" style={{ gap: '0.75rem' }}>
                <div className="mode-tile-header">
                  <div className="mode-icon-box" aria-hidden="true">
                    <Trophy size={22} strokeWidth={1.9} />
                  </div>
                  <div>
                    <h3>Stake &amp; Win</h3>
                    <p>
                      Stake{' '}
                      {tokenConfig
                        ? `${formatXlm(tokenConfig.minStake)}–${formatXlm(tokenConfig.maxStake)}`
                        : '1–10'}{' '}
                      XLM and answer 10 questions for up to 2.0x payout.
                    </p>
                  </div>
                </div>

                <div className="grid-2" style={{ gap: '0.4rem' }}>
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
                style={{ width: '100%' }}
                onClick={() => onOpenStakeModal(stakeCategory)}
              >
                <span>Play Now</span>
                <ArrowRight size={16} strokeWidth={2} aria-hidden="true" />
              </button>
            </div>

            {/* Practice Mode */}
            <div className="mode-tile">
              <div className="stack" style={{ gap: '0.75rem' }}>
                <div className="mode-tile-header">
                  <div className="mode-icon-box navy" aria-hidden="true">
                    <GraduationCap size={23} strokeWidth={1.9} />
                  </div>
                  <div>
                    <h3>Practice Mode</h3>
                    <p>Test your knowledge with zero wallet popups or XLM risk.</p>
                  </div>
                </div>

                <div className="grid-2" style={{ gap: '0.4rem' }}>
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
                  <div className="alert alert-error" style={{ padding: '0.6rem 0.75rem' }}>
                    <AlertCircle size={15} strokeWidth={2} style={{ flexShrink: 0 }} />
                    <span>{practiceError}</span>
                  </div>
                )}
              </div>

              <button
                type="button"
                className="btn btn-outline"
                style={{ width: '100%' }}
                disabled={practiceLoading}
                onClick={() => void handlePractice()}
              >
                {practiceLoading ? (
                  <Loader2 size={16} className="spin" aria-hidden="true" />
                ) : null}
                <span>{practiceLoading ? 'Loading...' : 'Practice'}</span>
                {!practiceLoading && <ArrowRight size={16} strokeWidth={2} aria-hidden="true" />}
              </button>
            </div>
          </div>
        </div>

        {/* Top Players (Real Backend Leaderboard Only) */}
        <div className="card stack">
          <div className="row-between">
            <div className="row">
              <Trophy size={19} strokeWidth={2} color="#0b2db8" aria-hidden="true" />
              <h2 style={{ margin: 0, fontSize: '1.15rem' }}>Top Players</h2>
            </div>
            <button type="button" className="btn-link" onClick={onNavigateLeaderboard}>
              <span>View Leaderboard</span>
              <ArrowRight size={14} strokeWidth={2} aria-hidden="true" />
            </button>
          </div>

          {topLoading ? (
            <div className="row muted" style={{ padding: '1rem 0' }}>
              <Loader2 size={16} className="spin" aria-hidden="true" />
              <span>Loading live leaderboard...</span>
            </div>
          ) : topError ? (
            <div className="alert alert-info" style={{ fontSize: '0.84rem' }}>
              <Info size={16} strokeWidth={1.9} style={{ flexShrink: 0, marginTop: 2 }} />
              <span>Live leaderboard unavailable: {topError}</span>
            </div>
          ) : !topPlayers || topPlayers.length === 0 ? (
            <div className="card-subtle muted" style={{ fontSize: '0.87rem', lineHeight: 1.5 }}>
              No resolved staked rounds recorded yet on this API. Complete a Stake &amp; Win or Daily
              Challenge round to claim rank #1.
            </div>
          ) : (
            <div>
              {topPlayers.map((entry) => (
                <div key={entry.player} className="player-row">
                  <div className="row" style={{ gap: '0.65rem' }}>
                    <span
                      className={`rank-circle ${entry.rank <= 3 ? `rank-${entry.rank}` : ''}`}
                    >
                      {entry.rank}
                    </span>
                    <span className="avatar-circle" aria-hidden="true">
                      <User size={16} strokeWidth={1.9} />
                    </span>
                    <div>
                      <div className="mono" style={{ fontWeight: 700, fontSize: '0.86rem' }}>
                        {shortAddress(entry.player)}
                      </div>
                      <div className="muted" style={{ fontSize: '0.76rem' }}>
                        {entry.roundsPlayed}{' '}
                        {entry.roundsPlayed === 1 ? 'round' : 'rounds'} &middot; best{' '}
                        {entry.bestScore}/10
                      </div>
                    </div>
                  </div>
                  <strong style={{ color: 'var(--navy)', fontSize: '0.9rem', whiteSpace: 'nowrap' }}>
                    {formatXlm(entry.totalWonStroops)} XLM
                  </strong>
                </div>
              ))}
            </div>
          )}

          <div className="card-subtle" style={{ fontSize: '0.8rem', color: 'var(--text-secondary)' }}>
            <strong>Payouts:</strong> 10/10 = 2.0x &middot; 8&ndash;9 = 1.5x &middot; 7 = 1.2x
            &middot; 0&ndash;6 = 0.0x. Every round is committed on-chain before questions are
            served.
          </div>
        </div>
      </section>
    </div>
  );
}
