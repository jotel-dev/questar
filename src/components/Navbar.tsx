import { Home, LogOut, Trophy, User, Wallet } from 'lucide-react';
import { formatXlm, shortAddress } from '../lib/questarContract';

export type NavPage = 'home' | 'quiz' | 'results' | 'leaderboard' | 'profile';

interface NavbarProps {
  currentPage: NavPage;
  onNavigate: (page: NavPage) => void;
  walletAddress: string | null;
  walletName: string | null;
  connecting: boolean;
  owedStroops: bigint;
  onConnect: () => void;
  onDisconnect: () => void;
}

export function Navbar({
  currentPage,
  onNavigate,
  walletAddress,
  walletName,
  connecting,
  owedStroops,
  onConnect,
  onDisconnect,
}: NavbarProps) {
  return (
    <>
      <div className="testnet-banner" role="status">
        <strong>Stellar Testnet Only — Unaudited Contract:</strong> Questar runs on Stellar
        Testnet with native <strong>XLM only</strong>. Smart contracts are unaudited — do not use
        mainnet funds.
      </div>
      <header className="navbar">
        <div className="navbar-inner">
          <button
            type="button"
            className="brand"
            onClick={() => onNavigate('home')}
            aria-label="Questar Home"
          >
            <span>Questar</span>
            <span className="brand-pill">Testnet XLM</span>
          </button>

          <nav className="nav-links" aria-label="Main navigation">
            <button
              type="button"
              className={`nav-btn ${currentPage === 'home' ? 'active' : ''}`}
              onClick={() => onNavigate('home')}
            >
              <Home size={16} />
              <span>Play</span>
            </button>
            <button
              type="button"
              className={`nav-btn ${currentPage === 'leaderboard' ? 'active' : ''}`}
              onClick={() => onNavigate('leaderboard')}
            >
              <Trophy size={16} />
              <span>Leaderboard</span>
            </button>
            <button
              type="button"
              className={`nav-btn ${currentPage === 'profile' ? 'active' : ''}`}
              onClick={() => onNavigate('profile')}
            >
              <User size={16} />
              <span>Profile</span>
            </button>
          </nav>

          <div className="wallet-area">
            {walletAddress ? (
              <>
                {owedStroops > 0n && (
                  <button
                    type="button"
                    className="btn btn-success btn-sm"
                    onClick={() => onNavigate('profile')}
                    title="You have withdrawable XLM payouts"
                  >
                    Owed: {formatXlm(owedStroops)} XLM
                  </button>
                )}
                <button
                  type="button"
                  className="btn btn-secondary btn-sm mono"
                  onClick={() => onNavigate('profile')}
                  title={walletName ? `${walletName}: ${walletAddress}` : walletAddress}
                >
                  <Wallet size={14} />
                  <span>{shortAddress(walletAddress)}</span>
                </button>
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  onClick={onDisconnect}
                  aria-label="Disconnect wallet"
                  title="Disconnect wallet"
                >
                  <LogOut size={14} />
                </button>
              </>
            ) : (
              <button
                type="button"
                className="btn btn-primary btn-sm"
                onClick={onConnect}
                disabled={connecting}
              >
                <Wallet size={15} />
                <span>{connecting ? 'Connecting...' : 'Connect Wallet'}</span>
              </button>
            )}
          </div>
        </div>
      </header>
    </>
  );
}
