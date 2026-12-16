/**
 * Stellar Testnet helpers backed by `@stellar/stellar-sdk`.
 */

import { Networks, StrKey } from '@stellar/stellar-sdk';

export const TESTNET_CONTRACT_ID =
  'CDDSGRKHZQAZPYJIETYOET3IDW5TYP6FKZRLAAVCBUHVRGKOXP6BHKQ2';

export const TESTNET_NATIVE_XLM_SAC_ID =
  'CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC';

export const STELLAR_TESTNET_CONFIG = {
  // Mock mode is strictly development-only; production builds always use the live contract.
  useMock: !import.meta.env.PROD && import.meta.env.VITE_USE_MOCK !== 'false',
  networkName: 'Testnet',
  networkPassphrase:
    import.meta.env.VITE_STELLAR_NETWORK_PASSPHRASE || Networks.TESTNET,
  rpcUrl:
    import.meta.env.VITE_STELLAR_RPC_URL ||
    'https://soroban-testnet.stellar.org',
  contractId: import.meta.env.VITE_QUESTAR_CONTRACT_ID || TESTNET_CONTRACT_ID,
  verifierUrl: import.meta.env.VITE_VERIFIER_URL || 'http://localhost:8787',
  nativeXlmSacId:
    import.meta.env.VITE_NATIVE_XLM_SAC_ID || TESTNET_NATIVE_XLM_SAC_ID,
} as const;

export function txExplorerUrl(txHash: string): string {
  return `https://stellar.expert/explorer/testnet/tx/${txHash}`;
}

export function contractExplorerUrl(contractId: string): string {
  return `https://stellar.expert/explorer/testnet/contract/${contractId}`;
}

export function isValidAccountAddress(address: string): boolean {
  return StrKey.isValidEd25519PublicKey(address.trim());
}

export function isValidContractAddress(address: string): boolean {
  return StrKey.isValidContract(address.trim());
}

export function isValidStellarAddress(address: string): boolean {
  const trimmed = address.trim();
  return (
    StrKey.isValidEd25519PublicKey(trimmed) || StrKey.isValidContract(trimmed)
  );
}

/**
 * Generates deterministic, valid Stellar StrKey addresses for local mock personas.
 * Contains no private keys or secrets.
 */
export function makeDemoAccountAddress(seedByte: number): string {
  const raw = new Uint8Array(32);
  raw.fill(seedByte & 0xff);
  raw[0] = (seedByte * 17 + 3) & 0xff;
  return StrKey.encodeEd25519PublicKey(
    raw as Parameters<typeof StrKey.encodeEd25519PublicKey>[0],
  );
}

export function makeDemoContractAddress(seedByte: number): string {
  const raw = new Uint8Array(32);
  raw.fill(seedByte & 0xff);
  raw[0] = (seedByte * 31 + 7) & 0xff;
  return StrKey.encodeContract(
    raw as Parameters<typeof StrKey.encodeContract>[0],
  );
}

export function shortenAddress(address: string, head = 5, tail = 4): string {
  if (address.length <= head + tail + 3) return address;
  return `${address.slice(0, head)}…${address.slice(-tail)}`;
}

/**
 * Formats an integer token amount (e.g. stroops with 7 decimals) into a readable string.
 */
export function formatTokenAmount(
  amount: bigint,
  decimals = 7,
  symbol = 'XLM',
): string {
  const neg = amount < 0n;
  const abs = neg ? -amount : amount;
  const base = 10n ** BigInt(decimals);
  const whole = abs / base;
  const frac = abs % base;

  const fracStr =
    frac === 0n
      ? ''
      : '.' + frac.toString().padStart(decimals, '0').replace(/0+$/, '');
  return `${neg ? '-' : ''}${whole.toString()}${fracStr} ${symbol}`;
}

/**
 * Parses a decimal token amount string (e.g. "25.5") into base units (`bigint`).
 */
export function parseTokenAmount(input: string, decimals = 7): bigint | null {
  const trimmed = input.trim();
  if (!/^\d+(\.\d+)?$/.test(trimmed)) return null;
  const [wholePart, fracPart = ''] = trimmed.split('.');
  if (fracPart.length > decimals) return null;
  const paddedFrac = fracPart.padEnd(decimals, '0');
  return BigInt(wholePart) * 10n ** BigInt(decimals) + BigInt(paddedFrac || '0');
}

export function formatTimestamp(unixSeconds: bigint): string {
  const ms = Number(unixSeconds) * 1000;
  return new Date(ms).toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function formatTimeRemaining(deadline: bigint, now: bigint): string {
  const diff = Number(deadline - now);
  if (diff <= 0) return 'Deadline passed';
  const days = Math.floor(diff / 86_400);
  const hours = Math.floor((diff % 86_400) / 3_600);
  const minutes = Math.floor((diff % 3_600) / 60);
  if (days > 0) return `${days}d ${hours}h left`;
  if (hours > 0) return `${hours}h ${minutes}m left`;
  return `${Math.max(1, minutes)}m left`;
}
