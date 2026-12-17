import { AlertCircle, Calendar, Loader2, RefreshCw, Trophy } from 'lucide-react';
import { useEffect, useState } from 'react';
import {
  fetchLeaderboard,
  type AllTimeLeaderboardEntry,
  type DailyLeaderboardEntry,
} from '../lib/api';
import { formatXlm, shortAddress } from '../lib/questarContract';

export function Leaderboard() {
  const [mode, setMode] = useState<'daily' | 'all'>('daily');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [dailyDate, setDailyDate] = useState<string | null>(null);
  const [dailyEntries, setDailyEntries] = useState<DailyLeaderboardEntry[]>([]);
  const [allTimeEntries, setAllTimeEntries] = useState<AllTimeLeaderboardEntry[]>([]);

  async function load(selectedMode: 'daily' | 'all') {
    setLoading(true);
    setError(null);
    try {
      const res = await fetchLeaderboard(selectedMode);
      if (res.mode === 'daily') {
        setDailyDate(res.dateUtc);
        setDailyEntries(res.entries);
      } else {
        setAllTimeEntries(res.entries);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    let cancelled = false;
    fetchLeaderboard(mode)
      .then((res) => {
        if (cancelled) return;
        setError(null);
        if (res.mode === 'daily') {
          setDailyDate(res.dateUtc);
          setDailyEntries(res.entries);
        } else {
          setAllTimeEntries(res.entries);
        }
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
  }, [mode]);

  function selectMode(nextMode: 'daily' | 'all') {
    if (nextMode !== mode) {
      setLoading(true);
      setMode(nextMode);
    }
  }

  return (
    <div className="stack" style={{ maxWidth: 900, margin: '0 auto' }}>
      <div className="row-between">
        <div className="row">
          <Trophy size={22} strokeWidth={1.9} color="#0b2db8" aria-hidden="true" />
          <h1 style={{ margin: 0, fontSize: '1.5rem' }}>Leaderboard</h1>
          {mode === 'daily' && dailyDate && <span className="badge">{dailyDate} UTC</span>}
        </div>

        <div className="row">
          <button
            type="button"
            className={`btn btn-sm ${mode === 'daily' ? 'btn-primary' : 'btn-secondary'}`}
            onClick={() => selectMode('daily')}
          >
            <Calendar size={14} />
            <span>Daily Challenge</span>
          </button>
          <button
            type="button"
            className={`btn btn-sm ${mode === 'all' ? 'btn-primary' : 'btn-secondary'}`}
            onClick={() => selectMode('all')}
          >
            <Trophy size={14} />
            <span>All-Time XLM Won</span>
          </button>
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            onClick={() => void load(mode)}
            disabled={loading}
            aria-label="Refresh leaderboard"
          >
            <RefreshCw size={14} className={loading ? 'spin' : ''} />
          </button>
        </div>
      </div>

      {error && (
        <div className="alert alert-error">
          <AlertCircle size={18} style={{ flexShrink: 0 }} />
          <span>{error}</span>
        </div>
      )}

      <div className="card">
        {loading ? (
          <div className="row muted">
            <Loader2 size={18} className="spin" />
            <span>Loading live leaderboard from API...</span>
          </div>
        ) : mode === 'daily' ? (
          dailyEntries.length === 0 ? (
            <p className="muted" style={{ margin: 0 }}>
              No Daily Challenge rounds recorded yet for {dailyDate ?? 'today'}. Stake XLM on the
              Daily Challenge to claim #1.
            </p>
          ) : (
            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>Rank</th>
                    <th>Player</th>
                    <th>Round</th>
                    <th>Score</th>
                    <th>XLM Payout</th>
                  </tr>
                </thead>
                <tbody>
                  {dailyEntries.map((row) => (
                    <tr key={`${row.player}-${row.roundId}`}>
                      <td><strong>#{row.rank}</strong></td>
                      <td className="mono">{shortAddress(row.player)}</td>
                      <td>#{row.roundId}</td>
                      <td><strong>{row.score}/10</strong></td>
                      <td>{formatXlm(row.payoutStroops)} XLM</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )
        ) : allTimeEntries.length === 0 ? (
          <p className="muted" style={{ margin: 0 }}>
            No resolved staked rounds recorded yet on this API instance.
          </p>
        ) : (
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Rank</th>
                  <th>Player</th>
                  <th>Resolved Rounds</th>
                  <th>Best Score</th>
                  <th>Total Won (XLM)</th>
                </tr>
              </thead>
              <tbody>
                {allTimeEntries.map((row) => (
                  <tr key={row.player}>
                    <td><strong>#{row.rank}</strong></td>
                    <td className="mono">{shortAddress(row.player)}</td>
                    <td>{row.roundsPlayed}</td>
                    <td>{row.bestScore}/10</td>
                    <td><strong>{formatXlm(row.totalWonStroops)} XLM</strong></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
