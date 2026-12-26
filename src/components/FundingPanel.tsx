import { useEffect, useState } from 'react';
import { needsTestXlm } from '../lib/testnetBalance';

export function FundingPanel({ address }: { address: string }) {
  const [refresh, setRefresh] = useState(0);
  const [state, setState] = useState<'checking' | 'empty' | 'funded' | 'error'>('checking');
  useEffect(() => {
    const controller = new AbortController();
    needsTestXlm(address, AbortSignal.any([controller.signal, AbortSignal.timeout(15000)]))
      .then((empty) => {
        if (!controller.signal.aborted) setState(empty ? 'empty' : 'funded');
      })
      .catch(() => {
        if (!controller.signal.aborted) setState('error');
      });
    return () => controller.abort();
  }, [address, refresh]);
  if (state === 'funded') return null;
  return (
    <section className="alert alert-info row-between" aria-label="Testnet wallet balance">
      <div role="status">
        {state === 'empty' && <>
          <a href={`https://friendbot.stellar.org/?addr=${encodeURIComponent(address)}`} target="_blank" rel="noreferrer"><strong>Get free test XLM</strong> ↗</a>
          <p>Fund your wallet with Friendbot, then refresh your balance.</p>
        </>}
        {state === 'error' && 'Could not check your Testnet balance.'}
        {state === 'checking' && 'Checking your Testnet balance…'}
      </div>
      <button className="btn btn-secondary" disabled={state === 'checking'} onClick={() => {
        setState('checking');
        setRefresh((value) => value + 1);
      }}>Refresh balance</button>
    </section>
  );
}
