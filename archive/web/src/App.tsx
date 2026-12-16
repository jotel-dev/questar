import { useCallback, useEffect, useState } from 'react';
import { DEMO_WALLETS } from './data/sampleQuests';
import type { QuestarClient } from './lib/client';
import { formatQuestarError } from './lib/errors';
import type { MockQuestarClient } from './lib/mockClient';
import { RealQuestarClient } from './lib/realClient';
import {
  STELLAR_TESTNET_CONFIG,
  contractExplorerUrl,
  shortenAddress,
} from './lib/stellar';
import {
  connectStellarWallet,
  disconnectStellarWallet,
  signChallengeWithWallet,
  subscribeWalletEvents,
} from './lib/wallet';
import { ClaimPage } from './pages/ClaimPage';
import { CreateQuestPage } from './pages/CreateQuestPage';
import { PlayQuestPage } from './pages/PlayQuestPage';
import { QuestListPage, type RouteName } from './pages/QuestListPage';
import { RevealPage } from './pages/RevealPage';
import type { Quest } from './types/questar';

const NAV_ITEMS: { id: RouteName; label: string }[] = [
  { id: 'quests', label: 'Quests' },
  { id: 'create', label: 'Create' },
  { id: 'play', label: 'Play' },
  { id: 'claim', label: 'Claim' },
  { id: 'reveal', label: 'Reveal & Reclaim' },
];

export function App() {
  const useMock = STELLAR_TESTNET_CONFIG.useMock;

  const [client, setClient] = useState<QuestarClient | null>(null);
  const [quests, setQuests] = useState<Quest[]>([]);
  const [clientBanner, setClientBanner] = useState<string | null>(null);
  const [route, setRoute] = useState<RouteName>('quests');
  const [selectedQuestId, setSelectedQuestId] = useState<bigint | null>(1n);
  const [activeWallet, setActiveWallet] = useState<string>(
    useMock ? DEMO_WALLETS[1].address : '',
  );
  const [walletBusy, setWalletBusy] = useState(false);
  const [walletError, setWalletError] = useState<string | null>(null);
  const [now, setNow] = useState<bigint>(BigInt(Math.floor(Date.now() / 1000)));

  const refresh = useCallback(async (activeClient: QuestarClient) => {
    setNow(activeClient.getNow());
    try {
      const list = await activeClient.listQuests();
      setQuests(list);
      setClientBanner(null);
    } catch (err) {
      setQuests([]);
      setClientBanner(formatQuestarError(err));
    }
  }, []);

  useEffect(() => {
    let cancelled = false;
    if (useMock) {
      void import('./lib/mockClient').then(async ({ createSeededMockClient }) => {
        const seeded = await createSeededMockClient();
        if (cancelled) return;
        setClient(seeded);
        await refresh(seeded);
      });
    } else {
      const real = new RealQuestarClient();
      setClient(real);
      void refresh(real);
    }
    return () => {
      cancelled = true;
    };
  }, [refresh, useMock]);

  useEffect(() => {
    if (useMock) return undefined;
    return subscribeWalletEvents((addr) => {
      setActiveWallet(addr ?? '');
    });
  }, [useMock]);

  function handleNavigate(nextRoute: RouteName, questId?: bigint) {
    if (questId !== undefined) {
      setSelectedQuestId(questId);
    }
    setRoute(nextRoute);
  }

  function handleAdvanceClock(seconds: bigint) {
    if (!client || !client.isMock) return;
    (client as MockQuestarClient).advanceTime(seconds);
    void refresh(client);
  }

  async function handleConnectWallet() {
    setWalletError(null);
    setWalletBusy(true);
    try {
      const address = await connectStellarWallet();
      setActiveWallet(address);
    } catch (err) {
      setWalletError(formatQuestarError(err));
    } finally {
      setWalletBusy(false);
    }
  }

  async function handleDisconnectWallet() {
    setWalletError(null);
    try {
      await disconnectStellarWallet();
      setActiveWallet('');
    } catch (err) {
      setWalletError(formatQuestarError(err));
    }
  }

  const signMessageForVerify = useMock
    ? undefined
    : async (message: string) => {
        if (!activeWallet) {
          throw new Error('Connect a Stellar wallet to sign this submission.');
        }
        return signChallengeWithWallet(message, activeWallet);
      };

  return (
    <div className="app-shell">
      <header className="topbar">
        <div className="topbar-inner">
          <div
            className="brand"
            role="button"
            tabIndex={0}
            onClick={() => handleNavigate('quests')}
            onKeyDown={(e) => {
              if (e.key === 'Enter' || e.key === ' ') handleNavigate('quests');
            }}
          >
            <div className="brand-mark">Q</div>
            <div>
              <div className="brand-title">Questar</div>
              <div className="brand-sub">
                Stellar {STELLAR_TESTNET_CONFIG.networkName} · Soroban Trivia
              </div>
            </div>
          </div>

          <nav className="nav-pills" aria-label="Primary navigation">
            {NAV_ITEMS.map((item) => (
              <button
                key={item.id}
                type="button"
                className={`nav-btn ${route === item.id ? 'active' : ''}`}
                onClick={() => handleNavigate(item.id)}
              >
                {item.label}
              </button>
            ))}
          </nav>
        </div>
      </header>

      <div className="wallet-bar">
        <div className="wallet-bar-inner">
          {useMock ? (
            <>
              <div className="wallet-controls">
                <span className="badge badge-info">Mock Client (In-Memory)</span>
                <label htmlFor="wallet-select" className="muted">
                  Active Wallet:
                </label>
                <select
                  id="wallet-select"
                  className="select-inline"
                  value={activeWallet}
                  onChange={(e) => setActiveWallet(e.target.value)}
                >
                  {DEMO_WALLETS.map((w) => (
                    <option key={w.address} value={w.address}>
                      {w.label} ({shortenAddress(w.address)})
                    </option>
                  ))}
                </select>
              </div>

              <div className="wallet-controls">
                <span className="muted">Simulate Deadline:</span>
                <button
                  type="button"
                  className="btn btn-sm"
                  onClick={() => handleAdvanceClock(360n)}
                >
                  +6m
                </button>
                <button
                  type="button"
                  className="btn btn-sm"
                  onClick={() => handleAdvanceClock(7_500n)}
                >
                  +2h
                </button>
              </div>
            </>
          ) : (
            <>
              <div className="wallet-controls">
                <span className="badge badge-active">
                  Testnet Contract{' '}
                  <a
                    href={contractExplorerUrl(STELLAR_TESTNET_CONFIG.contractId)}
                    target="_blank"
                    rel="noreferrer"
                    className="mono"
                    style={{ color: 'inherit', textDecoration: 'underline' }}
                  >
                    {shortenAddress(STELLAR_TESTNET_CONFIG.contractId, 5, 4)} ↗
                  </a>
                </span>
                {activeWallet ? (
                  <span className="mono">{shortenAddress(activeWallet, 7, 6)}</span>
                ) : (
                  <span className="muted">No wallet connected</span>
                )}
              </div>

              <div className="wallet-controls">
                {activeWallet ? (
                  <button
                    type="button"
                    className="btn btn-sm"
                    onClick={handleDisconnectWallet}
                  >
                    Disconnect
                  </button>
                ) : (
                  <button
                    type="button"
                    className="btn btn-sm btn-primary"
                    disabled={walletBusy}
                    onClick={handleConnectWallet}
                  >
                    {walletBusy ? 'Connecting…' : 'Connect Wallet'}
                  </button>
                )}
              </div>
            </>
          )}
        </div>
      </div>

      <main className="main-container">
        {walletError && (
          <div className="alert alert-error" style={{ marginBottom: '1rem' }}>
            {walletError}
          </div>
        )}

        {clientBanner && (
          <div className="alert alert-warning" style={{ marginBottom: '1rem' }}>
            {clientBanner}
          </div>
        )}

        {!client ? (
          <div className="card">
            <p className="muted">Initializing Questar Client…</p>
          </div>
        ) : route === 'quests' ? (
          <QuestListPage
            client={client}
            quests={quests}
            now={now}
            onNavigate={handleNavigate}
          />
        ) : route === 'create' ? (
          <CreateQuestPage
            client={client}
            activeWallet={activeWallet}
            onCreated={(questId) => {
              void refresh(client);
              setSelectedQuestId(questId);
            }}
          />
        ) : route === 'play' ? (
          <PlayQuestPage
            client={client}
            quests={quests}
            selectedQuestId={selectedQuestId}
            activeWallet={activeWallet}
            signMessage={signMessageForVerify}
            now={now}
            onSelectQuest={setSelectedQuestId}
            onSubmitted={() => void refresh(client)}
            onGoToClaim={(questId) => handleNavigate('claim', questId)}
          />
        ) : route === 'claim' ? (
          <ClaimPage
            client={client}
            quests={quests}
            selectedQuestId={selectedQuestId}
            activeWallet={activeWallet}
            onSelectQuest={setSelectedQuestId}
            onClaimed={() => void refresh(client)}
            onGoToPlay={(questId) => handleNavigate('play', questId)}
          />
        ) : (
          <RevealPage
            client={client}
            quests={quests}
            selectedQuestId={selectedQuestId}
            activeWallet={activeWallet}
            now={now}
            onSelectQuest={setSelectedQuestId}
            onMutated={() => void refresh(client)}
          />
        )}
      </main>

      <footer className="footer">
        Questar · Stellar Hacks: Full Orbit · Testnet Only · Commit-Reveal
        Trivia (0% house edge, no staking)
      </footer>
    </div>
  );
}
