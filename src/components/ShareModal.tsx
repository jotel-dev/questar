import { Check, Copy, ExternalLink, Share2, X } from 'lucide-react';
import { useState } from 'react';
import { explorerTxUrl, formatXlm, getMultiplierLabel } from '../lib/questarContract';

export interface ShareModalProps {
  open: boolean;
  mode: 'staked' | 'practice';
  roundId?: string;
  category: string;
  score: number;
  total: number;
  stakeStroops?: string;
  payoutStroops?: string;
  commitmentHash?: string;
  commitmentVerified?: boolean;
  resolveTxHash?: string | null;
  onClose: () => void;
}

export function ShareModal({
  open,
  mode,
  roundId,
  category,
  score,
  total,
  stakeStroops,
  payoutStroops,
  commitmentHash,
  commitmentVerified,
  resolveTxHash,
  onClose,
}: ShareModalProps) {
  const [copied, setCopied] = useState(false);

  if (!open) return null;

  const multiplier = getMultiplierLabel(score);
  const summaryLines =
    mode === 'staked'
      ? [
          `Questar (Stellar Testnet) — Round #${roundId ?? '?'} (${category})`,
          `Score: ${score}/${total} (${multiplier})`,
          stakeStroops && payoutStroops
            ? `Staked: ${formatXlm(stakeStroops)} XLM -> Payout: ${formatXlm(payoutStroops)} XLM`
            : '',
          commitmentHash
            ? `Commitment: ${commitmentHash} (${commitmentVerified ? 'Verified on-chain' : 'Pending verification'})`
            : '',
          resolveTxHash ? `Resolve Tx: ${explorerTxUrl(resolveTxHash)}` : '',
        ].filter(Boolean)
      : [
          `Questar Practice (${category})`,
          `Score: ${score}/${total}`,
          'Play non-custodial XLM trivia on Stellar Testnet!',
        ];

  const shareText = summaryLines.join('\n');

  async function handleCopy() {
    try {
      await navigator.clipboard.writeText(shareText);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // Clipboard API unavailable in insecure context.
    }
  }

  return (
    <div className="modal-backdrop" role="dialog" aria-modal="true" aria-labelledby="share-modal-title">
      <div className="modal-box stack">
        <div className="row-between">
          <div className="row">
            <Share2 size={18} />
            <h2 id="share-modal-title" style={{ margin: 0, fontSize: '1.15rem' }}>
              Share Your Result
            </h2>
          </div>
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            onClick={onClose}
            aria-label="Close share modal"
          >
            <X size={16} />
          </button>
        </div>

        <pre className="code-block">{shareText}</pre>

        <div className="row-between">
          {resolveTxHash ? (
            <a
              href={explorerTxUrl(resolveTxHash)}
              target="_blank"
              rel="noreferrer"
              className="btn btn-secondary btn-sm"
            >
              <span>View on Stellar Expert</span>
              <ExternalLink size={14} />
            </a>
          ) : (
            <span />
          )}

          <button type="button" className="btn btn-primary" onClick={handleCopy}>
            {copied ? <Check size={16} /> : <Copy size={16} />}
            <span>{copied ? 'Copied!' : 'Copy Summary'}</span>
          </button>
        </div>
      </div>
    </div>
  );
}
