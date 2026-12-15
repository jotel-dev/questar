/**
 * Stellar Testnet wallet connection and SEP-0043 `signMessage` helper powered by
 * `@creit.tech/stellar-wallets-kit` (Freighter, Albedo, xBull, Lobstr, Hana, Rabet, etc.).
 */

import { StellarWalletsKit } from '@creit.tech/stellar-wallets-kit';
import { defaultModules } from '@creit.tech/stellar-wallets-kit/modules/utils';
import { KitEventType, Networks } from '@creit.tech/stellar-wallets-kit/types';
import { STELLAR_TESTNET_CONFIG } from './stellar';

let initialized = false;

export function initWalletKit(): void {
  if (initialized) return;
  StellarWalletsKit.init({
    network: Networks.TESTNET,
    modules: defaultModules(),
  });
  initialized = true;
}

export async function connectStellarWallet(): Promise<string> {
  initWalletKit();
  const { address } = await StellarWalletsKit.authModal();
  return address;
}

export async function disconnectStellarWallet(): Promise<void> {
  if (!initialized) return;
  await StellarWalletsKit.disconnect();
}

/**
 * Signs a Soroban transaction XDR with the connected Stellar wallet.
 */
export async function signTransactionWithWallet(
  xdr: string,
  opts?: { networkPassphrase?: string; address?: string },
): Promise<{ signedTxXdr: string; signerAddress?: string }> {
  initWalletKit();
  return StellarWalletsKit.signTransaction(xdr, {
    address: opts?.address,
    networkPassphrase:
      opts?.networkPassphrase ?? STELLAR_TESTNET_CONFIG.networkPassphrase,
  });
}

/**
 * Signs the verifier challenge `"questar:verify:<quest_id>:<nonce>"` using the
 * connected Stellar wallet (SEP-53).
 */
export async function signChallengeWithWallet(
  message: string,
  address: string,
): Promise<string> {
  initWalletKit();
  const { signedMessage } = await StellarWalletsKit.signMessage(message, {
    address,
    networkPassphrase: STELLAR_TESTNET_CONFIG.networkPassphrase,
  });
  return signedMessage;
}

export function subscribeWalletEvents(
  onAddressChange: (address: string | null) => void,
): () => void {
  initWalletKit();
  const unsubState = StellarWalletsKit.on(
    KitEventType.STATE_UPDATED,
    (event) => {
      onAddressChange(event.payload.address ?? null);
    },
  );
  const unsubDisconnect = StellarWalletsKit.on(
    KitEventType.DISCONNECT,
    () => {
      onAddressChange(null);
    },
  );
  return () => {
    unsubState();
    unsubDisconnect();
  };
}
