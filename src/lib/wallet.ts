import { StrKey } from '@stellar/stellar-sdk';
import { Networks, StellarWalletsKit } from '@creit.tech/stellar-wallets-kit';
import { VarialModule, VARIAL_ID } from '@creit.tech/stellar-wallets-kit/modules/varial';
import { xBullModule } from '@creit.tech/stellar-wallets-kit/modules/xbull';
import { LobstrModule } from '@creit.tech/stellar-wallets-kit/modules/lobstr';
import { HanaModule } from '@creit.tech/stellar-wallets-kit/modules/hana';
import { KleverModule } from '@creit.tech/stellar-wallets-kit/modules/klever';
import type { ModuleInterface } from '@creit.tech/stellar-wallets-kit/types';
import { getQuestarClientConfig } from './questarContract';

export type WalletErrorCode =
  | 'NO_WALLET_FOUND'
  | 'WRONG_NETWORK'
  | 'USER_REJECTED'
  | 'SIGNING_UNSUPPORTED'
  | 'WALLET_ERROR';

export class WalletError extends Error {
  readonly code: WalletErrorCode;

  constructor(code: WalletErrorCode, message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = 'WalletError';
    this.code = code;
  }
}

export interface ConnectedWallet {
  address: string;
  walletId: string;
  walletName: string;
  networkPassphrase: string | null;
}

export interface WalletKitAdapter {
  init(params: { network: Networks; modules: ModuleInterface[] }): void;
  authModal(): Promise<{ address: string }>;
  getSelectedModule(): Pick<ModuleInterface, 'productId' | 'productName'> | null;
  getNetwork(): Promise<{ network: string; networkPassphrase: string }>;
  signTransaction(
    xdr: string,
    opts: { address: string; networkPassphrase: string },
  ): Promise<{ signedTxXdr: string }>;
  signMessage(
    message: string,
    opts: { address: string; networkPassphrase: string },
  ): Promise<{ signedMessage: string }>;
  disconnect(): Promise<void>;
}

/**
 * Wallet module IDs in `@creit.tech/stellar-wallets-kit@2.8.0` known not to implement SEP-53 `signMessage`.
 */
export const SIGN_MESSAGE_UNSUPPORTED_IDS = new Set([
  'albedo',
  'rabet',
  'LEDGER',
  'TREZOR',
]);

export function mapPassphraseToKitNetwork(passphrase: string): Networks {
  const normalized = passphrase.trim();
  if (normalized === Networks.PUBLIC) return Networks.PUBLIC;
  if (normalized === Networks.FUTURENET) return Networks.FUTURENET;
  if (normalized === Networks.SANDBOX) return Networks.SANDBOX;
  if (normalized === Networks.STANDALONE) return Networks.STANDALONE;
  return Networks.TESTNET;
}

/**
 * Builds the curated module list with Varial (formerly Freighter, `productId: "varial"`) first,
 * followed by other Stellar Wallets Kit modules that implement SEP-53 `signMessage`.
 * Avoids `defaultModules()` because `@metamask/connect-stellar` eagerly opens a window postMessage
 * transport in its constructor and `Albedo`/`Rabet` do not support SEP-53 `signMessage`.
 */
export function buildWalletModules(): ModuleInterface[] {
  return [
    new VarialModule(),
    new xBullModule(),
    new LobstrModule(),
    new HanaModule(),
    new KleverModule(),
  ];
}

export function extractRawErrorMessage(err: unknown): string {
  if (err instanceof Error) return err.message;
  if (typeof err === 'string') return err;
  if (err && typeof err === 'object') {
    const obj = err as {
      message?: unknown;
      ext?: unknown;
      error?: { message?: unknown; code?: unknown };
    };
    if (typeof obj.error?.message === 'string' && obj.error.message.trim()) {
      return obj.error.message.trim();
    }
    if (typeof obj.message === 'string' && obj.message.trim()) {
      return obj.message.trim();
    }
    if (typeof obj.ext === 'string' && obj.ext.trim()) {
      return obj.ext.trim();
    }
  }
  return 'Unexpected wallet error';
}

export function classifyWalletError(
  err: unknown,
  walletLabel = 'Selected wallet',
): WalletError {
  if (err instanceof WalletError) return err;

  const raw = extractRawErrorMessage(err);
  const codeVal =
    err && typeof err === 'object' && 'code' in err
      ? (err as { code?: unknown }).code
      : undefined;

  if (
    /does not support.*signMessage|signMessage.*not supported|not implement.*signMessage|signing.*not supported/i.test(
      raw,
    )
  ) {
    return new WalletError(
      'SIGNING_UNSUPPORTED',
      `${walletLabel} does not support SEP-53 message signing, which Questar requires for session sign-in. Please connect with Varial (formerly Freighter) on Stellar Testnet.`,
      { cause: err },
    );
  }

  if (
    /wrong network|network mismatch|networkPassphrase|switch.*testnet|public global stellar/i.test(
      raw,
    )
  ) {
    return new WalletError(
      'WRONG_NETWORK',
      `Wrong wallet network. Switch your wallet to Stellar Testnet (${Networks.TESTNET}) and try again.`,
      { cause: err },
    );
  }

  if (
    /not connected|not installed|not available|not found|no wallet|extension.*missing|provider is not available/i.test(
      raw,
    )
  ) {
    return new WalletError(
      'NO_WALLET_FOUND',
      'No Stellar wallet extension detected. Install or unlock Varial (formerly Freighter), allow this site in extension settings, and reload the page.',
      { cause: err },
    );
  }

  if (
    codeVal === -1 ||
    /closed the modal|user declined|user rejected|rejected|cancelled|canceled|denied|not allowed/i.test(
      raw,
    )
  ) {
    return new WalletError(
      'USER_REJECTED',
      'Wallet connection or signature was cancelled in your wallet. Approve the prompt in Varial (formerly Freighter) to continue.',
      { cause: err },
    );
  }

  return new WalletError('WALLET_ERROR', raw, { cause: err });
}

function isUnsupportedFeatureError(err: unknown): boolean {
  const raw = extractRawErrorMessage(err);
  return /does not support|not supported|not implemented/i.test(raw);
}

export function createWalletController(
  adapter: WalletKitAdapter,
  getExpectedPassphrase: () => string = () => getQuestarClientConfig().networkPassphrase,
  createModules: () => ModuleInterface[] = buildWalletModules,
) {
  let initialized = false;
  let selectedWalletName: string | null = null;
  let selectedWalletId: string | null = null;

  function ensureInitialized(): void {
    if (initialized) return;
    const expectedPassphrase = getExpectedPassphrase();
    adapter.init({
      network: mapPassphraseToKitNetwork(expectedPassphrase),
      modules: createModules(),
    });
    initialized = true;
  }

  async function connect(): Promise<ConnectedWallet> {
    ensureInitialized();
    const expectedPassphrase = getExpectedPassphrase().trim();

    let address: string;
    try {
      const res = await adapter.authModal();
      address = res.address;
    } catch (err) {
      throw classifyWalletError(err);
    }

    if (!StrKey.isValidEd25519PublicKey(address)) {
      await disconnect();
      throw new WalletError(
        'WALLET_ERROR',
        'Wallet returned an invalid Stellar public key. Make sure your account is unlocked on Stellar Testnet.',
      );
    }

    const mod = adapter.getSelectedModule();
    const walletId = mod?.productId ?? 'unknown';
    const walletName =
      walletId === VARIAL_ID ? 'Varial (Freighter)' : mod?.productName || 'Stellar Wallet';

    // Reject wallets that cannot perform SEP-53 message signing required for backend sign-in.
    if (SIGN_MESSAGE_UNSUPPORTED_IDS.has(walletId)) {
      await disconnect();
      throw new WalletError(
        'SIGNING_UNSUPPORTED',
        `${walletName} does not support SEP-53 message signing, which Questar requires for session sign-in. Please connect with Varial (formerly Freighter) on Stellar Testnet.`,
      );
    }

    // Verify wallet network matches Stellar Testnet when the wallet exposes getNetwork() (Varial does).
    let detectedPassphrase: string | null = null;
    try {
      const net = await adapter.getNetwork();
      detectedPassphrase = net.networkPassphrase?.trim() || null;
      if (detectedPassphrase && detectedPassphrase !== expectedPassphrase) {
        await disconnect();
        const label = net.network ? `${net.network} (${detectedPassphrase})` : detectedPassphrase;
        throw new WalletError(
          'WRONG_NETWORK',
          `Wrong wallet network: ${walletName} is set to ${label}. Switch to Stellar Testnet (${expectedPassphrase}) and reconnect.`,
        );
      }
    } catch (err) {
      if (err instanceof WalletError) throw err;
      if (!isUnsupportedFeatureError(err)) {
        await disconnect();
        throw classifyWalletError(err, walletName);
      }
    }

    selectedWalletId = walletId;
    selectedWalletName = walletName;

    return {
      address,
      walletId,
      walletName,
      networkPassphrase: detectedPassphrase,
    };
  }

  async function signTransaction(
    xdr: string,
    address: string,
    networkPassphrase: string,
  ): Promise<string> {
    ensureInitialized();
    try {
      const { signedTxXdr } = await adapter.signTransaction(xdr, {
        address,
        networkPassphrase,
      });
      if (!signedTxXdr) {
        throw new WalletError('WALLET_ERROR', 'Wallet returned an empty signed transaction.');
      }
      return signedTxXdr;
    } catch (err) {
      throw classifyWalletError(err, selectedWalletName ?? 'Selected wallet');
    }
  }

  async function signMessage(
    message: string,
    address: string,
    networkPassphrase: string,
  ): Promise<string> {
    ensureInitialized();
    try {
      const res = await adapter.signMessage(message, {
        address,
        networkPassphrase,
      });
      if (typeof res.signedMessage !== 'string' || !res.signedMessage.trim()) {
        throw new WalletError(
          'SIGNING_UNSUPPORTED',
          `${selectedWalletName ?? 'Selected wallet'} returned an empty message signature. Use Varial (formerly Freighter) on Stellar Testnet.`,
        );
      }
      return res.signedMessage.trim();
    } catch (err) {
      throw classifyWalletError(err, selectedWalletName ?? 'Selected wallet');
    }
  }

  async function disconnect(): Promise<void> {
    if (initialized) {
      try {
        await adapter.disconnect();
      } catch {
        // Some browser extensions do not expose programmatic disconnect.
      }
    }
    selectedWalletName = null;
    selectedWalletId = null;
  }

  return {
    connect,
    signTransaction,
    signMessage,
    disconnect,
    getSelectedWalletName: () => selectedWalletName,
    getSelectedWalletId: () => selectedWalletId,
  };
}

const defaultKitAdapter: WalletKitAdapter = {
  init: (params) => StellarWalletsKit.init(params),
  authModal: () => StellarWalletsKit.authModal(),
  getSelectedModule: () => {
    try {
      const mod = StellarWalletsKit.selectedModule;
      return { productId: mod.productId, productName: mod.productName };
    } catch {
      return null;
    }
  },
  getNetwork: () => StellarWalletsKit.getNetwork(),
  signTransaction: (xdr, opts) => StellarWalletsKit.signTransaction(xdr, opts),
  signMessage: (message, opts) => StellarWalletsKit.signMessage(message, opts),
  disconnect: () => StellarWalletsKit.disconnect(),
};

const defaultController = createWalletController(defaultKitAdapter);

export const connectWalletModal = (): Promise<ConnectedWallet> => defaultController.connect();
export const signTransactionWithWallet = (
  xdr: string,
  address: string,
  networkPassphrase: string,
): Promise<string> => defaultController.signTransaction(xdr, address, networkPassphrase);
export const signMessageWithWallet = (
  message: string,
  address: string,
  networkPassphrase: string,
): Promise<string> => defaultController.signMessage(message, address, networkPassphrase);
export const disconnectWallet = (): Promise<void> => defaultController.disconnect();
export const getSelectedWalletName = (): string | null => defaultController.getSelectedWalletName();
