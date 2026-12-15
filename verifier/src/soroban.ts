import {
  Address,
  BASE_FEE,
  Contract,
  Keypair,
  Networks,
  StrKey,
  TransactionBuilder,
  nativeToScVal,
  rpc,
} from '@stellar/stellar-sdk';

export interface VerifierChainConfig {
  rpcUrl: string;
  networkPassphrase: string;
  contractId: string;
  verifierSecretKey: string;
  dryRun: boolean;
}

export interface SubmitResultInput {
  questId: bigint;
  player: string;
  score: number;
}

export interface SubmitResultReceipt {
  mode: 'dry-run' | 'submitted';
  questId: string;
  player: string;
  score: number;
  verifierPublicKey: string | null;
  contractId: string | null;
  txHash: string | null;
  status: string;
}

/**
 * Reads Soroban verifier configuration strictly from environment variables.
 * Never logs or exposes `VERIFIER_SECRET_KEY`.
 */
export function loadChainConfigFromEnv(
  env: NodeJS.ProcessEnv = process.env,
): VerifierChainConfig {
  return {
    rpcUrl: env.STELLAR_RPC_URL || 'https://soroban-testnet.stellar.org',
    networkPassphrase: env.STELLAR_NETWORK_PASSPHRASE || Networks.TESTNET,
    contractId: (env.QUESTAR_CONTRACT_ID || '').trim(),
    verifierSecretKey: (env.VERIFIER_SECRET_KEY || '').trim(),
    dryRun: (env.DRY_RUN ?? 'true').toLowerCase() !== 'false',
  };
}

/**
 * Derives the public key of the configured verifier, if `VERIFIER_SECRET_KEY` is set.
 */
export function getConfiguredVerifierPublicKey(
  config: VerifierChainConfig,
): string | null {
  if (!config.verifierSecretKey) return null;
  if (!StrKey.isValidEd25519SecretSeed(config.verifierSecretKey)) return null;
  return Keypair.fromSecret(config.verifierSecretKey).publicKey();
}

/**
 * Submits `submit_result(quest_id: u64, player: Address, score: u32)` to the
 * Questar Soroban contract on Stellar Testnet, signed by `VERIFIER_SECRET_KEY`.
 *
 * When `DRY_RUN=true` (default prior to Testnet deployment), validates inputs
 * and returns a structured dry-run receipt without broadcasting.
 */
export async function submitResultOnChain(
  input: SubmitResultInput,
  config: VerifierChainConfig = loadChainConfigFromEnv(),
): Promise<SubmitResultReceipt> {
  if (!StrKey.isValidEd25519PublicKey(input.player)) {
    throw new Error('Invalid Stellar player address (expected G... public key).');
  }
  if (!Number.isInteger(input.score) || input.score < 0 || input.score > 100) {
    throw new Error('Score must be an integer between 0 and 100.');
  }

  const verifierPublicKey = getConfiguredVerifierPublicKey(config);

  if (config.dryRun) {
    return {
      mode: 'dry-run',
      questId: input.questId.toString(),
      player: input.player,
      score: input.score,
      verifierPublicKey,
      contractId: config.contractId || null,
      txHash: null,
      status: 'DRY_RUN_READY',
    };
  }

  if (!config.contractId || !StrKey.isValidContract(config.contractId)) {
    throw new Error(
      'QUESTAR_CONTRACT_ID must be a valid Soroban contract ID (C...) when DRY_RUN=false.',
    );
  }
  if (!config.verifierSecretKey || !StrKey.isValidEd25519SecretSeed(config.verifierSecretKey)) {
    throw new Error(
      'VERIFIER_SECRET_KEY must be a valid Stellar Ed25519 secret seed (S...) when DRY_RUN=false.',
    );
  }

  const verifierKeypair = Keypair.fromSecret(config.verifierSecretKey);
  const server = new rpc.Server(config.rpcUrl);
  const sourceAccount = await server.getAccount(verifierKeypair.publicKey());

  const contract = new Contract(config.contractId);
  const callOp = contract.call(
    'submit_result',
    nativeToScVal(input.questId, { type: 'u64' }),
    new Address(input.player).toScVal(),
    nativeToScVal(input.score, { type: 'u32' }),
  );

  const tx = new TransactionBuilder(sourceAccount, {
    fee: BASE_FEE,
    networkPassphrase: config.networkPassphrase,
  })
    .addOperation(callOp)
    .setTimeout(60)
    .build();

  const preparedTx = await server.prepareTransaction(tx);
  preparedTx.sign(verifierKeypair);

  const sendResponse = await server.sendTransaction(preparedTx);
  if (sendResponse.status === 'ERROR') {
    throw new Error(
      `Soroban submit_result rejected by RPC: ${JSON.stringify(sendResponse.errorResult ?? sendResponse.status)}`,
    );
  }

  return {
    mode: 'submitted',
    questId: input.questId.toString(),
    player: input.player,
    score: input.score,
    verifierPublicKey: verifierKeypair.publicKey(),
    contractId: config.contractId,
    txHash: sendResponse.hash,
    status: sendResponse.status,
  };
}
