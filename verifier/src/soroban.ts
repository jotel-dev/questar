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
  xdr,
} from '@stellar/stellar-sdk';

export const TESTNET_CONTRACT_ID =
  'CDDSGRKHZQAZPYJIETYOET3IDW5TYP6FKZRLAAVCBUHVRGKOXP6BHKQ2';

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

export interface RevealOnChainInput {
  questId: bigint;
  answers: Buffer;
  salt: Buffer;
}

export interface ChainTxReceipt {
  mode: 'dry-run' | 'submitted';
  questId: string;
  verifierPublicKey: string | null;
  contractId: string | null;
  txHash: string | null;
  explorerUrl: string | null;
  status: string;
}

export interface SubmitResultReceipt extends ChainTxReceipt {
  player: string;
  score: number;
}

export function txExplorerUrl(txHash: string | null): string | null {
  return txHash
    ? `https://stellar.expert/explorer/testnet/tx/${txHash}`
    : null;
}

/**
 * Reads Soroban verifier configuration strictly from environment variables.
 * Never logs or exposes `VERIFIER_SECRET_KEY`.
 */
export function loadChainConfigFromEnv(
  env: NodeJS.ProcessEnv = process.env,
): VerifierChainConfig {
  const contractId = (env.QUESTAR_CONTRACT_ID || TESTNET_CONTRACT_ID).trim();
  const verifierSecretKey = (env.VERIFIER_SECRET_KEY || '').trim();
  // Default to live submission when a secret key is configured unless DRY_RUN=true.
  const dryRunEnv = env.DRY_RUN?.trim().toLowerCase();
  const dryRun =
    dryRunEnv !== undefined ? dryRunEnv !== 'false' : verifierSecretKey === '';

  return {
    rpcUrl: env.STELLAR_RPC_URL || 'https://soroban-testnet.stellar.org',
    networkPassphrase: env.STELLAR_NETWORK_PASSPHRASE || Networks.TESTNET,
    contractId,
    verifierSecretKey,
    dryRun,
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

async function pollTransaction(
  server: rpc.Server,
  txHash: string,
  maxAttempts = 30,
  intervalMs = 1500,
): Promise<rpc.Api.GetTransactionResponse> {
  for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
    const res = await server.getTransaction(txHash);
    if (res.status !== rpc.Api.GetTransactionStatus.NOT_FOUND) {
      return res;
    }
    await new Promise((resolve) => setTimeout(resolve, intervalMs));
  }
  throw new Error(`Timed out waiting for transaction ${txHash} confirmation.`);
}

async function sendSignedContractCall(
  config: VerifierChainConfig,
  operation: xdr.Operation,
  methodLabel: string,
): Promise<{ txHash: string; status: string; verifierPublicKey: string }> {
  if (!config.contractId || !StrKey.isValidContract(config.contractId)) {
    throw new Error(
      'QUESTAR_CONTRACT_ID must be a valid Soroban contract ID (C...) when DRY_RUN=false.',
    );
  }
  if (
    !config.verifierSecretKey ||
    !StrKey.isValidEd25519SecretSeed(config.verifierSecretKey)
  ) {
    throw new Error(
      'VERIFIER_SECRET_KEY must be a valid Stellar Ed25519 secret seed (S...) when DRY_RUN=false.',
    );
  }

  const verifierKeypair = Keypair.fromSecret(config.verifierSecretKey);
  const server = new rpc.Server(config.rpcUrl);
  const sourceAccount = await server.getAccount(verifierKeypair.publicKey());

  const tx = new TransactionBuilder(sourceAccount, {
    fee: BASE_FEE,
    networkPassphrase: config.networkPassphrase,
  })
    .addOperation(operation)
    .setTimeout(60)
    .build();

  const preparedTx = await server.prepareTransaction(tx);
  preparedTx.sign(verifierKeypair);

  const sendResponse = await server.sendTransaction(preparedTx);
  if (sendResponse.status === 'ERROR') {
    throw new Error(
      `Soroban ${methodLabel} rejected by RPC: ${JSON.stringify(sendResponse.errorResult ?? sendResponse.status)}`,
    );
  }

  const finalRes = await pollTransaction(server, sendResponse.hash);
  if (finalRes.status !== rpc.Api.GetTransactionStatus.SUCCESS) {
    throw new Error(
      `Soroban ${methodLabel} transaction ${sendResponse.hash} failed with status ${finalRes.status}.`,
    );
  }

  return {
    txHash: sendResponse.hash,
    status: finalRes.status,
    verifierPublicKey: verifierKeypair.publicKey(),
  };
}

/**
 * Submits `submit_result(quest_id: u64, player: Address, score: u32)` on-chain
 * on Stellar Testnet, signed by `VERIFIER_SECRET_KEY`, and waits for finality.
 */
export async function submitResultOnChain(
  input: SubmitResultInput,
  config: VerifierChainConfig = loadChainConfigFromEnv(),
): Promise<SubmitResultReceipt> {
  if (!StrKey.isValidEd25519PublicKey(input.player)) {
    throw new Error(
      'Invalid Stellar player address (expected G... public key).',
    );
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
      explorerUrl: null,
      status: 'DRY_RUN_READY',
    };
  }

  const contract = new Contract(config.contractId);
  const callOp = contract.call(
    'submit_result',
    nativeToScVal(input.questId, { type: 'u64' }),
    new Address(input.player).toScVal(),
    nativeToScVal(input.score, { type: 'u32' }),
  );

  const sent = await sendSignedContractCall(config, callOp, 'submit_result');
  return {
    mode: 'submitted',
    questId: input.questId.toString(),
    player: input.player,
    score: input.score,
    verifierPublicKey: sent.verifierPublicKey,
    contractId: config.contractId,
    txHash: sent.txHash,
    explorerUrl: txExplorerUrl(sent.txHash),
    status: sent.status,
  };
}

/**
 * Submits `reveal(quest_id: u64, answers: Bytes, salt: Bytes)` on-chain after
 * the quest deadline using the verifier account to pay transaction fees.
 */
export async function revealOnChain(
  input: RevealOnChainInput,
  config: VerifierChainConfig = loadChainConfigFromEnv(),
): Promise<ChainTxReceipt> {
  const verifierPublicKey = getConfiguredVerifierPublicKey(config);

  if (config.dryRun) {
    return {
      mode: 'dry-run',
      questId: input.questId.toString(),
      verifierPublicKey,
      contractId: config.contractId || null,
      txHash: null,
      explorerUrl: null,
      status: 'DRY_RUN_READY',
    };
  }

  const contract = new Contract(config.contractId);
  const callOp = contract.call(
    'reveal',
    nativeToScVal(input.questId, { type: 'u64' }),
    nativeToScVal(input.answers, { type: 'bytes' }),
    nativeToScVal(input.salt, { type: 'bytes' }),
  );

  const sent = await sendSignedContractCall(config, callOp, 'reveal');
  return {
    mode: 'submitted',
    questId: input.questId.toString(),
    verifierPublicKey: sent.verifierPublicKey,
    contractId: config.contractId,
    txHash: sent.txHash,
    explorerUrl: txExplorerUrl(sent.txHash),
    status: sent.status,
  };
}
