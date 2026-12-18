import { Keypair } from '@stellar/stellar-sdk';
import { Networks } from '@creit.tech/stellar-wallets-kit';
import { FREIGHTER_ID, VARIAL_ID } from '@creit.tech/stellar-wallets-kit/modules/varial';
import { describe, expect, it, vi } from 'vitest';
import { DEFAULT_NETWORK_PASSPHRASE, mapContractError } from './questarContract';
import {
  WalletError,
  buildWalletModules,
  classifyWalletError,
  createWalletController,
  mapPassphraseToKitNetwork,
  type WalletKitAdapter,
} from './wallet';

function makeMockAdapter(overrides: Partial<WalletKitAdapter> = {}): WalletKitAdapter {
  const player = Keypair.random();
  return {
    init: vi.fn(),
    authModal: vi.fn(async () => ({ address: player.publicKey() })),
    getSelectedModule: vi.fn(() => ({ productId: VARIAL_ID, productName: 'Varial' })),
    getNetwork: vi.fn(async () => ({
      network: 'TESTNET',
      networkPassphrase: DEFAULT_NETWORK_PASSPHRASE,
    })),
    signTransaction: vi.fn(async () => ({ signedTxXdr: 'SIGNED_XDR_TEST' })),
    signMessage: vi.fn(async () => ({ signedMessage: 'c2lnbmVkLW1lc3NhZ2U=' })),
    disconnect: vi.fn(async () => {}),
    ...overrides,
  };
}

describe('wallet connection and SEP-53 signing flow', () => {
  it('enables Varial (formerly Freighter) first in the module list and matches Testnet passphrase', () => {
    const modules = buildWalletModules();
    expect(modules.length).toBeGreaterThan(0);
    expect(modules[0]?.productId).toBe(VARIAL_ID);
    expect(FREIGHTER_ID).toBe(VARIAL_ID);
    // Ensure Varial is not duplicated in the list.
    expect(modules.filter((m) => m.productId === VARIAL_ID)).toHaveLength(1);

    expect(mapPassphraseToKitNetwork(DEFAULT_NETWORK_PASSPHRASE)).toBe(Networks.TESTNET);
    expect(mapPassphraseToKitNetwork(Networks.PUBLIC)).toBe(Networks.PUBLIC);
  });

  it('connects a mocked Varial wallet on Testnet and signs messages and transactions', async () => {
    const kp = Keypair.random();
    const adapter = makeMockAdapter({
      authModal: vi.fn(async () => ({ address: kp.publicKey() })),
    });
    const controller = createWalletController(
      adapter,
      () => DEFAULT_NETWORK_PASSPHRASE,
      () => [],
    );

    const connected = await controller.connect();
    expect(adapter.init).toHaveBeenCalledWith({
      network: Networks.TESTNET,
      modules: [],
    });
    expect(connected).toEqual({
      address: kp.publicKey(),
      walletId: VARIAL_ID,
      walletName: 'Varial (Freighter)',
      networkPassphrase: DEFAULT_NETWORK_PASSPHRASE,
    });

    const sig = await controller.signMessage(
      'Questar Session Authentication',
      kp.publicKey(),
      DEFAULT_NETWORK_PASSPHRASE,
    );
    expect(sig).toBe('c2lnbmVkLW1lc3NhZ2U=');

    const signedXdr = await controller.signTransaction(
      'UNSIGNED_XDR',
      kp.publicKey(),
      DEFAULT_NETWORK_PASSPHRASE,
    );
    expect(signedXdr).toBe('SIGNED_XDR_TEST');
  });

  it('reports NO_WALLET_FOUND when Varial extension is missing or disconnected', async () => {
    const adapter = makeMockAdapter({
      authModal: vi.fn(async () => {
        throw { code: -3, message: 'Varial is not connected' };
      }),
    });
    const controller = createWalletController(
      adapter,
      () => DEFAULT_NETWORK_PASSPHRASE,
      () => [],
    );

    await expect(controller.connect()).rejects.toMatchObject({
      name: 'WalletError',
      code: 'NO_WALLET_FOUND',
    });
  });

  it('disconnects and reports WRONG_NETWORK when wallet is on Mainnet instead of Testnet', async () => {
    const adapter = makeMockAdapter({
      getNetwork: vi.fn(async () => ({
        network: 'PUBLIC',
        networkPassphrase: Networks.PUBLIC,
      })),
    });
    const controller = createWalletController(
      adapter,
      () => DEFAULT_NETWORK_PASSPHRASE,
      () => [],
    );

    try {
      await controller.connect();
      expect.unreachable('connect should have thrown WRONG_NETWORK');
    } catch (err) {
      expect(err).toBeInstanceOf(WalletError);
      expect((err as WalletError).code).toBe('WRONG_NETWORK');
      expect((err as WalletError).message).toMatch(/Stellar Testnet/i);
    }
    expect(adapter.disconnect).toHaveBeenCalledTimes(1);
  });

  it('reports USER_REJECTED clearly instead of [object Object] when kit throws a plain error object', async () => {
    const plainKitError = { code: -1, message: 'The user closed the modal.' };
    expect(mapContractError(plainKitError)).not.toContain('[object Object]');
    expect(mapContractError(plainKitError)).toMatch(/cancelled or rejected/i);

    const adapter = makeMockAdapter({
      authModal: vi.fn(async () => {
        throw plainKitError;
      }),
    });
    const controller = createWalletController(
      adapter,
      () => DEFAULT_NETWORK_PASSPHRASE,
      () => [],
    );

    await expect(controller.connect()).rejects.toMatchObject({
      code: 'USER_REJECTED',
    });
  });

  it('reports SIGNING_UNSUPPORTED when a wallet lacks SEP-53 signMessage support', async () => {
    // Case A: Known non-signing wallet (e.g. Albedo) rejected upfront on connect.
    const albedoAdapter = makeMockAdapter({
      getSelectedModule: vi.fn(() => ({ productId: 'albedo', productName: 'Albedo' })),
    });
    const albedoController = createWalletController(
      albedoAdapter,
      () => DEFAULT_NETWORK_PASSPHRASE,
      () => [],
    );
    await expect(albedoController.connect()).rejects.toMatchObject({
      code: 'SIGNING_UNSUPPORTED',
    });
    expect(albedoAdapter.disconnect).toHaveBeenCalledTimes(1);

    // Case B: Unknown wallet throws unsupported error during signMessage.
    const runtimeAdapter = makeMockAdapter({
      signMessage: vi.fn(async () => {
        throw { code: -3, message: 'Wallet does not support the "signMessage" function' };
      }),
    });
    const runtimeController = createWalletController(
      runtimeAdapter,
      () => DEFAULT_NETWORK_PASSPHRASE,
      () => [],
    );
    const connected = await runtimeController.connect();
    await expect(
      runtimeController.signMessage('nonce', connected.address, DEFAULT_NETWORK_PASSPHRASE),
    ).rejects.toMatchObject({
      code: 'SIGNING_UNSUPPORTED',
    });

    const classified = classifyWalletError({
      code: -3,
      message: 'Rabet does not support the "signMessage" function',
    });
    expect(classified.code).toBe('SIGNING_UNSUPPORTED');
  });
});
