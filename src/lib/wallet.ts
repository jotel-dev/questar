import { Networks, StellarWalletsKit } from '@creit.tech/stellar-wallets-kit';
import { defaultModules } from '@creit.tech/stellar-wallets-kit/modules/utils';

let initialized = false;
let selectedWalletName: string | null = null;

function ensureKitInitialized(): void {
  if (initialized) return;
  StellarWalletsKit.init({
    network: Networks.TESTNET,
    modules: defaultModules(),
  });
  initialized = true;
}

export interface ConnectedWallet {
  address: string;
  walletName: string;
}

/**
 * Opens the Stellar Wallets Kit modal (includes Varial — formerly Freighter — and other Testnet wallets)
 * and resolves with the selected public key (`G...`).
 */
export async function connectWalletModal(): Promise<ConnectedWallet> {
  ensureKitInitialized();
  const { address } = await StellarWalletsKit.authModal();

  let walletName = 'Stellar Wallet';
  try {
    const mod = StellarWalletsKit.selectedModule;
    if (mod?.productName) {
      walletName = mod.productName;
    }
  } catch {
    // Fallback to generic label if module metadata is unavailable.
  }

  selectedWalletName = walletName;
  return { address, walletName };
}

export async function signTransactionWithWallet(
  xdr: string,
  address: string,
  networkPassphrase: string,
): Promise<string> {
  ensureKitInitialized();
  const { signedTxXdr } = await StellarWalletsKit.signTransaction(xdr, {
    address,
    networkPassphrase,
  });
  return signedTxXdr;
}

export async function signMessageWithWallet(
  message: string,
  address: string,
  networkPassphrase: string,
): Promise<string> {
  ensureKitInitialized();
  const res = await StellarWalletsKit.signMessage(message, {
    address,
    networkPassphrase,
  });

  if (typeof res.signedMessage !== 'string' || !res.signedMessage.trim()) {
    throw new Error('Wallet returned an empty message signature');
  }
  return res.signedMessage.trim();
}

export async function disconnectWallet(): Promise<void> {
  if (initialized) {
    try {
      await StellarWalletsKit.disconnect();
    } catch {
      // Some browser extensions do not expose programmatic disconnect.
    }
  }
  selectedWalletName = null;
}

export function getSelectedWalletName(): string | null {
  return selectedWalletName;
}
