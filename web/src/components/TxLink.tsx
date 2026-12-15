import { shortenAddress, txExplorerUrl } from '../lib/stellar';

interface TxLinkProps {
  txHash: string | null | undefined;
  label?: string;
}

export function TxLink({ txHash, label = 'Transaction' }: TxLinkProps) {
  if (!txHash) return null;
  return (
    <div style={{ marginTop: '0.4rem', fontSize: '0.84rem' }}>
      {label}:{' '}
      <a
        href={txExplorerUrl(txHash)}
        target="_blank"
        rel="noreferrer"
        className="mono"
        style={{ color: 'var(--cyan)', textDecoration: 'underline' }}
      >
        {shortenAddress(txHash, 10, 8)} ↗
      </a>
    </div>
  );
}
