import { useCallback, useEffect, useState } from 'react';
import { DEMO_WALLETS } from './data/sampleQuests';
import {
  createSeededMockClient,
  type MockQuestarClient,
} from './lib/mockClient';
import { STELLAR_TESTNET_CONFIG, shortenAddress } from './lib/stellar';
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
  const [client, setClient] = useState<MockQuestarClient | null>(null);
  const [quests, setQuests] = useState<Quest[]>([]);
  const [route, setRoute] = useState<RouteName>('quests');
  const [selectedQuestId, setSelectedQuestId] = useState<bigint | null>(1n);
  const [activeWallet, setActiveWallet] = useState<string>(
    DEMO_WALLETS[1].address,
  );
  const [now, setNow] = useState<bigint>(BigInt(Math.floor(Date.now() / 1000)));

  const refresh = useCallback(async (activeClient: MockQuestarClient) => {
    const list = await activeClient.listQuests();
    setQuests(list);
    setNow(activeClient.getNow());
  }, []);

  useEffect(() => {
    let cancelled = false;
    void createSeededMockClient().then(async (seeded) => {
      if (cancelled) return;
      setClient(seeded);
      await refresh(seeded);
    });
    return () => {
      cancelled = true;
    };
  }, [refresh]);

  function handleNavigate(nextRoute: RouteName, questId?: bigint) {
    if (questId !== undefined) {
      setSelectedQuestId(questId);
    }
    setRoute(nextRoute);
  }

  function handleAdvanceClock(seconds: bigint) {
    if (!client) return;
    client.advanceTime(seconds);
    void refresh(client);
  }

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
        </div>
      </div>

      <main className="main-container">
        {!client ? (
          <div className="card">
            <p className="muted">Initializing Questar Mock Client…</p>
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
