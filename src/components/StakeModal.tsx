import { AlertCircle, CheckCircle2, Loader2, ShieldCheck, X } from 'lucide-react';
import { useEffect, useState } from 'react';
import { CATEGORIES, type RoundCategory } from '../lib/api';
import {
  formatXlm,
  parseXlmToStroops,
  validateStakeAmount,
  type TokenAccounting,
  type TokenConfig,
} from '../lib/questarContract';

export interface StakeModalProps {
  open: boolean;
  initialCategory: RoundCategory;
  walletAddress: string | null;
  tokenConfig: TokenConfig | null;
  accounting: TokenAccounting | null;
  activeRoundId: string | null;
  onClose: () => void;
  onConnectWallet: () => Promise<void>;
  onConfirmStake: (params: {
    category: RoundCategory;
    amountStroops: bigint;
    onProgress: (step: string) => void;
  }) => Promise<void>;
  onResumeActiveRound: (roundId: string, category: RoundCategory) => Promise<void>;
}

const PRESET_XLM = ['1', '2', '5', '10'];

export function StakeModal({
  open,
  initialCategory,
  walletAddress,
  tokenConfig,
  accounting,
  activeRoundId,
  onClose,
  onConnectWallet,
  onConfirmStake,
  onResumeActiveRound,
}: StakeModalProps) {
  const [category, setCategory] = useState<RoundCategory>(initialCategory);
  const [amountInput, setAmountInput] = useState('2');
  const [busy, setBusy] = useState(false);
  const [progressMsg, setProgressMsg] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    if (open) {
      setCategory(initialCategory);
      setErrorMsg(null);
      setProgressMsg(null);
    }
  }, [open, initialCategory]);

  if (!open) return null;

  const parsedStroops = parseXlmToStroops(amountInput);
  const validationError = validateStakeAmount(
    parsedStroops,
    tokenConfig,
    accounting,
    activeRoundId,
  );
  const maxWinText = parsedStroops ? `${formatXlm(parsedStroops * 2n)} XLM` : '—';

  async function handleStart() {
    setErrorMsg(null);
    if (!walletAddress) {
      try {
        setBusy(true);
        setProgressMsg('Opening Stellar Wallets Kit (Varial / Freighter & more)...');
        await onConnectWallet();
      } catch (err) {
        setErrorMsg(err instanceof Error ? err.message : String(err));
      } finally {
        setBusy(false);
        setProgressMsg(null);
      }
      return;
    }

    if (validationError || !parsedStroops) {
      setErrorMsg(validationError ?? 'Enter a valid XLM amount.');
      return;
    }

    try {
      setBusy(true);
      setProgressMsg('Preparing on-chain stake transaction...');
      await onConfirmStake({
        category,
        amountStroops: parsedStroops,
        onProgress: (step) => setProgressMsg(step),
      });
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
      setBusy(false);
      setProgressMsg(null);
    }
  }

  async function handleResume() {
    if (!activeRoundId) return;
    setErrorMsg(null);
    try {
      setBusy(true);
      setProgressMsg(`Resuming open Round #${activeRoundId}...`);
      await onResumeActiveRound(activeRoundId, category);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
      setBusy(false);
      setProgressMsg(null);
    }
  }

  return (
    <div className="modal-backdrop" role="dialog" aria-modal="true" aria-labelledby="stake-modal-title">
      <div className="modal-box stack">
        <div className="row-between">
          <div>
            <h2 id="stake-modal-title" style={{ margin: 0, fontSize: '1.25rem' }}>
              {category === 'daily' ? 'Stake Daily Challenge (XLM)' : 'Stake & Win (XLM)'}
            </h2>
            <p className="muted" style={{ margin: '0.2rem 0 0', fontSize: '0.86rem' }}>
              10 timed questions · Score 7+ to win up to 2.0x · Non-custodial Soroban pool
            </p>
          </div>
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            onClick={onClose}
            disabled={busy}
            aria-label="Close modal"
          >
            <X size={16} />
          </button>
        </div>

        <div className="stack" style={{ gap: '0.5rem' }}>
          <label className="stat-label">Category / Mode</label>
          <div className="grid-2" style={{ gap: '0.5rem' }}>
            {CATEGORIES.map((cat) => (
              <button
                key={cat}
                type="button"
                disabled={busy}
                className={`category-chip ${category === cat ? 'selected' : ''}`}
                onClick={() => setCategory(cat)}
              >
                {cat}
              </button>
            ))}
            <button
              type="button"
              disabled={busy}
              className={`category-chip ${category === 'daily' ? 'selected' : ''}`}
              style={{ gridColumn: '1 / -1' }}
              onClick={() => setCategory('daily')}
            >
              Daily Challenge (Same 10 UTC Daily Questions · Global Leaderboard)
            </button>
          </div>
        </div>

        {activeRoundId ? (
          <div className="alert alert-warning">
            <AlertCircle size={18} style={{ flexShrink: 0, marginTop: 2 }} />
            <div>
              <strong>Open Round #{activeRoundId} detected on-chain.</strong> The contract allows
              one open XLM round per wallet at a time. Resume Round #{activeRoundId} to fetch its
              questions (or check Profile for 2-hour timeout recovery).
            </div>
          </div>
        ) : (
          <div className="stack" style={{ gap: '0.55rem' }}>
            <div className="row-between">
              <label htmlFor="stake-xlm-input" className="stat-label">
                Stake Amount (XLM Only)
              </label>
              <span className="muted" style={{ fontSize: '0.8rem' }}>
                Limits:{' '}
                {tokenConfig
                  ? `${formatXlm(tokenConfig.minStake)}–${formatXlm(tokenConfig.maxStake)} XLM`
                  : '1–10 XLM'}
              </span>
            </div>

            <div className="row">
              {PRESET_XLM.map((val) => (
                <button
                  key={val}
                  type="button"
                  disabled={busy}
                  className={`btn btn-sm ${amountInput === val ? 'btn-primary' : 'btn-secondary'}`}
                  onClick={() => setAmountInput(val)}
                >
                  {val} XLM
                </button>
              ))}
            </div>

            <input
              id="stake-xlm-input"
              type="text"
              inputMode="decimal"
              className="input mono"
              value={amountInput}
              disabled={busy}
              onChange={(e) => setAmountInput(e.target.value)}
              placeholder="e.g. 2"
            />

            <div className="card-subtle row-between" style={{ fontSize: '0.86rem' }}>
              <div>
                <div className="muted">Max Payout (10/10 · 2.0x)</div>
                <strong>{maxWinText}</strong>
              </div>
              <div style={{ textAlign: 'right' }}>
                <div className="muted">Free House Pool</div>
                <strong>{accounting ? `${formatXlm(accounting.pool)} XLM` : 'Loading...'}</strong>
              </div>
            </div>
          </div>
        )}

        <div className="alert alert-info" style={{ fontSize: '0.83rem' }}>
          <ShieldCheck size={18} style={{ flexShrink: 0, marginTop: 2 }} />
          <div>
            <strong>Commit-Before-Serve & Timeout Safety:</strong> After you stake, the verifier
            commits the SHA-256 hash of your 10 questions, answers, and secret salt on-chain{' '}
            <em>before</em> serving questions. If a round stays unresolved for 7,200 seconds (2
            hours), you can reclaim 100% of your stake via <code>claim_timeout</code>.
          </div>
        </div>

        {progressMsg && (
          <div className="alert alert-info">
            <Loader2 size={18} className="spin" style={{ flexShrink: 0 }} />
            <span>{progressMsg}</span>
          </div>
        )}

        {errorMsg && (
          <div className="alert alert-error">
            <AlertCircle size={18} style={{ flexShrink: 0, marginTop: 2 }} />
            <span>{errorMsg}</span>
          </div>
        )}

        <div className="row-between">
          <button type="button" className="btn btn-secondary" onClick={onClose} disabled={busy}>
            Cancel
          </button>

          {activeRoundId ? (
            <button
              type="button"
              className="btn btn-primary"
              onClick={handleResume}
              disabled={busy}
            >
              {busy ? <Loader2 size={16} className="spin" /> : <CheckCircle2 size={16} />}
              <span>Resume Round #{activeRoundId}</span>
            </button>
          ) : (
            <button
              type="button"
              className="btn btn-primary"
              onClick={handleStart}
              disabled={busy || (Boolean(walletAddress) && Boolean(validationError))}
            >
              {busy ? <Loader2 size={16} className="spin" /> : <CheckCircle2 size={16} />}
              <span>
                {!walletAddress
                  ? 'Connect Wallet to Stake'
                  : `Stake ${amountInput || '0'} XLM & Play`}
              </span>
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
