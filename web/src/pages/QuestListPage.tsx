import {
  formatTimeRemaining,
  formatTokenAmount,
  shortenAddress,
} from '../lib/stellar';
import type { MockQuestarClient } from '../lib/mockClient';
import type { Quest } from '../types/questar';

export type RouteName = 'quests' | 'create' | 'play' | 'claim' | 'reveal';

interface QuestListPageProps {
  client: MockQuestarClient;
  quests: Quest[];
  now: bigint;
  onNavigate: (route: RouteName, questId?: bigint) => void;
}

export function QuestListPage({
  client,
  quests,
  now,
  onNavigate,
}: QuestListPageProps) {
  return (
    <section>
      <div className="page-header">
        <div>
          <h1>Trivia Quests on Stellar</h1>
          <p>
            Sponsor-funded learn-and-earn trivia backed by Soroban commit-reveal
            pools. No house edge, no staking — pass before slots fill to reserve
            your fixed payout.
          </p>
        </div>
        <button
          type="button"
          className="btn btn-primary"
          onClick={() => onNavigate('create')}
        >
          + Sponsor a Quest
        </button>
      </div>

      {quests.length === 0 ? (
        <div className="card">
          <h2>No quests yet</h2>
          <p className="muted">
            Create the first sponsor-funded trivia quest to test the full
            commit-reveal lifecycle.
          </p>
        </div>
      ) : (
        <div className="grid-cards">
          {quests.map((quest) => {
            const meta = client.getQuestMetadata(quest.id);
            const symbol = meta?.tokenSymbol ?? 'XLM';
            const decimals = meta?.tokenDecimals ?? 7;
            const ended = now >= quest.deadline;
            const slotsFull = quest.winnersReserved >= quest.maxWinners;
            const pctReserved = Math.min(
              100,
              Math.round((quest.winnersReserved / quest.maxWinners) * 100),
            );

            return (
              <article key={quest.id.toString()} className="card">
                <div className="card-title-row">
                  <div>
                    <div className="muted" style={{ fontSize: '0.76rem' }}>
                      Quest #{quest.id.toString()}
                    </div>
                    <h2>{meta?.title ?? `Quest #${quest.id.toString()}`}</h2>
                  </div>
                  <div style={{ display: 'flex', gap: '0.35rem', flexWrap: 'wrap' }}>
                    {ended ? (
                      <span className="badge badge-neutral">Ended</span>
                    ) : slotsFull ? (
                      <span className="badge badge-warning">Slots Full</span>
                    ) : (
                      <span className="badge badge-active">Active</span>
                    )}
                    {quest.revealed && (
                      <span className="badge badge-info">Revealed</span>
                    )}
                  </div>
                </div>

                {meta?.description && (
                  <p className="muted" style={{ margin: 0, fontSize: '0.88rem' }}>
                    {meta.description}
                  </p>
                )}

                <div className="stats-row">
                  <div className="stat-box">
                    <div className="stat-label">Reward</div>
                    <div className="stat-value">
                      {formatTokenAmount(quest.rewardPerPass, decimals, symbol)}
                    </div>
                  </div>
                  <div className="stat-box">
                    <div className="stat-label">Pass Score</div>
                    <div className="stat-value">&ge; {quest.passThreshold}%</div>
                  </div>
                  <div className="stat-box">
                    <div className="stat-label">Window</div>
                    <div className="stat-value">
                      {formatTimeRemaining(quest.deadline, now)}
                    </div>
                  </div>
                </div>

                <div>
                  <div
                    style={{
                      display: 'flex',
                      justifyContent: 'space-between',
                      fontSize: '0.8rem',
                      marginBottom: '0.35rem',
                    }}
                  >
                    <span className="muted">
                      Winner slots reserved (FCFS)
                    </span>
                    <strong>
                      {quest.winnersReserved} / {quest.maxWinners} (
                      {quest.winnersClaimed} claimed)
                    </strong>
                  </div>
                  <div className="progress-track">
                    <div
                      className="progress-fill"
                      style={{ width: `${pctReserved}%` }}
                    />
                  </div>
                </div>

                <div className="muted" style={{ fontSize: '0.78rem' }}>
                  Sponsor: <span className="mono">{shortenAddress(quest.sponsor)}</span>
                </div>

                <div className="actions-row">
                  <button
                    type="button"
                    className="btn btn-primary btn-sm"
                    onClick={() => onNavigate('play', quest.id)}
                  >
                    Play Quest
                  </button>
                  <button
                    type="button"
                    className="btn btn-sm"
                    onClick={() => onNavigate('claim', quest.id)}
                  >
                    Claim
                  </button>
                  <button
                    type="button"
                    className="btn btn-sm"
                    onClick={() => onNavigate('reveal', quest.id)}
                  >
                    Reveal / Reclaim
                  </button>
                </div>
              </article>
            );
          })}
        </div>
      )}
    </section>
  );
}
