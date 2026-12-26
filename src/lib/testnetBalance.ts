export async function needsTestXlm(address: string, signal: AbortSignal): Promise<boolean> {
  const response = await fetch(`https://horizon-testnet.stellar.org/accounts/${encodeURIComponent(address)}`, { signal });
  if (response.status === 404) return true;
  if (!response.ok) throw new Error('Could not check your Testnet balance.');
  const { balances } = await response.json() as { balances: Array<{ asset_type: string; balance: string }> };
  const native = balances.find((item) => item.asset_type === 'native');
  if (!native || !/^\d+(?:\.\d+)?$/.test(native.balance)) throw new Error('Missing XLM balance.');
  return /^0+(?:\.0+)?$/.test(native.balance);
}
