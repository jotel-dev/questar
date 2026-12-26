import { computePayoutStroops, formatXlm, parseXlmToStroops } from '../lib/questarContract';

export function StakePicker({ value, onChange, disabled }: {
  value: string; onChange: (value: string) => void; disabled?: boolean;
}) {
  const stake = parseXlmToStroops(value);
  const payout = (score: number) => formatXlm(computePayoutStroops(stake ?? 0n, score), 7);
  return <div className="stake-picker">
    <div className="stake-chips" role="group" aria-label="Stake in XLM">
      {Array.from({ length: 10 }, (_, i) => String(i + 1)).map((amount) =>
        <button key={amount} type="button" aria-pressed={value === amount} disabled={disabled}
          onClick={() => onChange(amount)}>{amount}</button>)}
    </div>
    <div aria-live="polite" className="payout-preview">
      <span>Winning payout</span>
      <strong>{stake ? `${payout(7)}–${payout(10)} XLM` : 'Choose a stake'}</strong>
      {stake && <small>7 correct pays {payout(7)} · 8–9 pays {payout(8)} · 10 pays {payout(10)} XLM. Below 7 pays zero.</small>}
    </div>
  </div>;
}
