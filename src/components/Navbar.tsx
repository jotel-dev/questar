import {
  AlertCircle,
  ArrowRight,
  Check,
  ChevronDown,
  Copy,
  History,
  Home,
  Info,
  LogOut,
  ShieldCheck,
  Trophy,
  User,
  Wallet,
  X,
} from 'lucide-react';
import { isServerWaking, subscribeToServer } from '../lib/serverRequest';
import { Loader2 } from 'lucide-react';
import { useState, useSyncExternalStore } from 'react';
import { formatXlm, shortAddress } from '../lib/questarContract';

export type NavPage = 'home' | 'quiz' | 'results' | 'leaderboard' | 'profile' | 'history' | 'guide';

interface AppShellProps {
  currentPage: NavPage;
  onNavigate: (page: NavPage) => void;
  onStartNow: () => void;
  walletAddress: string | null;
  walletName: string | null;
  connecting: boolean;
  owedStroops: bigint;
  walletError?: string | null;
  onDismissWalletError?: () => void;
  onConnect: () => void;
  onDisconnect: () => void;
  children: React.ReactNode;
}

const NAV_ITEMS: ReadonlyArray<{
  id: Extract<NavPage, 'home' | 'leaderboard' | 'profile' | 'history' | 'guide'>;
  label: string;
  Icon: typeof Home;
}> = [
  { id: 'home', label: 'Home', Icon: Home },
  { id: 'leaderboard', label: 'Leaderboard', Icon: Trophy },
  { id: 'profile', label: 'Profile', Icon: User },
  { id: 'history', label: 'History', Icon: History },
  { id: 'guide', label: 'How It Works', Icon: Info },
];

export function Navbar({
  currentPage,
  onNavigate,
  onStartNow,
  walletAddress,
  walletName,
  connecting,
  owedStroops,
  walletError,
  onDismissWalletError,
  onConnect,
  onDisconnect,
  children,
}: AppShellProps) {
  const waking = useSyncExternalStore(subscribeToServer, isServerWaking);
  const [walletMenuOpen, setWalletMenuOpen] = useState(false);
  const [copiedAddr, setCopiedAddr] = useState(false);

  const activeNav =
    currentPage === 'quiz' || currentPage === 'results' ? 'home' : currentPage;

  async function handleCopyAddress() {
    if (!walletAddress) return;
    try {
      await navigator.clipboard.writeText(walletAddress);
      setCopiedAddr(true);
      setTimeout(() => setCopiedAddr(false), 1800);
    } catch {
      // Clipboard unavailable.
    }
  }

  return (
    <>
      <div className="testnet-banner" role="status">
        <Info size={14} strokeWidth={2} aria-hidden="true" />
        <span>
          <strong>Stellar Testnet only · Unaudited contract</strong>
        </span>
      </div>

      {waking && <div role="status" className="waking-notice"><Loader2 size={18} className="spin" /> Waking the free server, this can take up to a minute</div>}
      <div className="app-shell">
        <aside className="sidebar" aria-label="Sidebar navigation">
          <div className="sidebar-top">
            <button
              type="button"
              className="sidebar-brand"
              onClick={() => onNavigate('home')}
              aria-label="Questar Home"
            >
              <img src="/assets/logo-wordmark.png" alt="Questar" />
            </button>

            <nav className="sidebar-nav" aria-label="Primary navigation">
              {NAV_ITEMS.map(({ id, label, Icon }) => (
                <button
                  key={id}
                  type="button"
                  className={`nav-item ${activeNav === id ? 'active' : ''}`}
                  aria-current={activeNav === id ? 'page' : undefined}
                  onClick={() => onNavigate(id)}
                >
                  <Icon size={19} strokeWidth={1.9} aria-hidden="true" />
                  <span>{label}</span>
                </button>
              ))}
            </nav>
          </div>

          <div className="sidebar-promo">
            <div className="promo-shield" aria-hidden="true">
              <ShieldCheck size={24} strokeWidth={2} />
            </div>
            <h3>Play. Earn. Repeat.</h3>
            <p>Sharpen your mind and win XLM rewards.</p>
            <button
              type="button"
              className="btn btn-primary btn-sm"
              style={{ width: '100%' }}
              onClick={onStartNow}
            >
              <span>Start Now</span>
              <ArrowRight size={15} strokeWidth={2} aria-hidden="true" />
            </button>
          </div>
        </aside>

        <div className="main-column">
          <header className="topbar">
            <div className="topbar-left">
              <button
                type="button"
                className="mobile-brand-btn"
                onClick={() => onNavigate('home')}
                aria-label="Questar Home"
              >
                <img src="/assets/logo-icon.png" alt="Questar" />
              </button>
              <div>
                <div className="welcome-sub">Welcome back,</div>
                <div className={`welcome-title ${walletAddress ? 'mono' : ''}`}>
                  {walletAddress ? shortAddress(walletAddress) : 'Guest Player'}
                </div>
              </div>
            </div>

            <div className="topbar-right">
              {walletAddress && owedStroops > 0n && (
                <button
                  type="button"
                  className="btn btn-success btn-sm"
                  onClick={() => onNavigate('profile')}
                  title="You have withdrawable XLM payouts"
                >
                  <span>Owed: {formatXlm(owedStroops)} XLM</span>
                </button>
              )}

              {walletAddress ? (
                <>
                  <button
                    type="button"
                    className="wallet-pill mono"
                    aria-expanded={walletMenuOpen}
                    aria-haspopup="menu"
                    onClick={() => setWalletMenuOpen((v) => !v)}
                  >
                    <Wallet size={16} strokeWidth={1.9} aria-hidden="true" />
                    <span>{shortAddress(walletAddress)}</span>
                    <ChevronDown size={15} strokeWidth={2} aria-hidden="true" />
                  </button>

                  {walletMenuOpen && (
                    <div className="wallet-menu" role="menu">
                      <div>
                        <div className="stat-label">{walletName ?? 'Stellar Wallet'}</div>
                        <div className="mono" style={{ fontSize: '0.76rem', marginTop: 4 }}>
                          {walletAddress}
                        </div>
                      </div>
                      <button
                        type="button"
                        className="btn btn-secondary btn-sm"
                        style={{ width: '100%' }}
                        onClick={() => void handleCopyAddress()}
                      >
                        {copiedAddr ? (
                          <Check size={14} strokeWidth={2} aria-hidden="true" />
                        ) : (
                          <Copy size={14} strokeWidth={2} aria-hidden="true" />
                        )}
                        <span>{copiedAddr ? 'Address Copied' : 'Copy Address'}</span>
                      </button>
                      <button
                        type="button"
                        className="btn btn-danger btn-sm"
                        style={{ width: '100%' }}
                        onClick={() => {
                          setWalletMenuOpen(false);
                          onDisconnect();
                        }}
                      >
                        <LogOut size={14} strokeWidth={2} aria-hidden="true" />
                        <span>Disconnect Wallet</span>
                      </button>
                    </div>
                  )}
                </>
              ) : (
                <button
                  type="button"
                  className="wallet-pill"
                  onClick={onConnect}
                  disabled={connecting}
                >
                  <Wallet size={16} strokeWidth={1.9} aria-hidden="true" />
                  <span>{connecting ? 'Connecting...' : 'Connect Wallet'}</span>
                </button>
              )}

              <button
                type="button"
                className="profile-circle-btn"
                onClick={() => {
                  setWalletMenuOpen(false);
                  onNavigate('profile');
                }}
                aria-label="Open Profile"
                title="Profile"
              >
                <User size={18} strokeWidth={1.9} aria-hidden="true" />
              </button>
            </div>
          </header>

          <main className="page-shell">
            {walletError && (
              <div
                className="alert alert-error row-between"
                role="alert"
                style={{ marginBottom: '1rem', alignItems: 'center' }}
              >
                <div className="row" style={{ alignItems: 'flex-start', flex: 1 }}>
                  <AlertCircle size={18} strokeWidth={1.9} style={{ flexShrink: 0, marginTop: 2 }} aria-hidden="true" />
                  <span>{walletError}</span>
                </div>
                {onDismissWalletError && (
                  <button
                    type="button"
                    className="btn btn-secondary btn-sm"
                    onClick={onDismissWalletError}
                    aria-label="Dismiss wallet error"
                  >
                    <X size={14} strokeWidth={2} aria-hidden="true" />
                  </button>
                )}
              </div>
            )}
            {children}
          </main>
        </div>
      </div>

      <nav className="mobile-bottom-nav" aria-label="Mobile navigation">
        {NAV_ITEMS.map(({ id, label, Icon }) => (
          <button
            key={id}
            type="button"
            className={`mobile-nav-btn ${activeNav === id ? 'active' : ''}`}
            aria-current={activeNav === id ? 'page' : undefined}
            onClick={() => onNavigate(id)}
          >
            <Icon size={19} strokeWidth={1.9} aria-hidden="true" />
            <span>{label}</span>
          </button>
        ))}
      </nav>
    </>
  );
}
