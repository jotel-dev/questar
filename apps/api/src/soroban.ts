import {
  Account,
  Address,
  BASE_FEE,
  Contract,
  Keypair,
  TransactionBuilder,
  nativeToScVal,
  rpc,
  scValToNative,
  xdr,
} from '@stellar/stellar-sdk';
import { DEFAULT_READONLY_ACCOUNT, type ApiConfig } from './config.js';

export type OnChainRoundStatus = 'Open' | 'Resolved' | 'TimedOut';

export interface OnChainRound {
  id: string;
  player: string;
  token: string;
  stake: bigint;
  maxPayout: bigint;
  createdAt: number;
  status: OnChainRoundStatus;
  score: number;
  payout: bigint;
  resolvedAt: number;
}

export interface ChainClient {
  getRound(roundId: string): Promise<OnChainRound | null>;
  getCommitment(roundId: string): Promise<string | null>;
  getOwed(player: string, token: string): Promise<bigint>;
  commitRound(roundId: string, hashHex: string): Promise<{ txHash: string }>;
  resolveRound(roundId: string, score: number): Promise<{ txHash: string; payout: bigint }>;
}

function parseRoundStatus(raw: unknown): OnChainRoundStatus {
  if (typeof raw === 'number' || typeof raw === 'bigint') {
    const n = Number(raw);
    if (n === 0) return 'Open';
    if (n === 1) return 'Resolved';
    if (n === 2) return 'TimedOut';
  }
  if (typeof raw === 'string') {
    if (raw === 'Open' || raw === 'Resolved' || raw === 'TimedOut') return raw;
  }
  if (Array.isArray(raw) && typeof raw[0] === 'string') {
    if (raw[0] === 'Open' || raw[0] === 'Resolved' || raw[0] === 'TimedOut') return raw[0];
  }
  throw new Error(`Unexpected on-chain RoundStatus value: ${JSON.stringify(raw)}`);
}

function toHexBytes32(raw: unknown): string | null {
  if (raw === null || raw === undefined) return null;
  if (raw instanceof Uint8Array || Buffer.isBuffer(raw)) {
    const hex = Buffer.from(raw).toString('hex').toLowerCase();
    return /^[0-9a-f]{64}$/.test(hex) ? hex : null;
  }
  if (typeof raw === 'string' && /^[0-9a-fA-F]{64}$/.test(raw)) {
    return raw.toLowerCase();
  }
  return null;
}

function delay(ms: number): Promise<void> {
  return new Promise((resolveDelay) => setTimeout(resolveDelay, ms));
}

export interface SorobanChainClientOptions {
  pollIntervalMs?: number;
  maxPollAttempts?: number;
}

export class SorobanChainClient implements ChainClient {
  private readonly server: rpc.Server;
  private readonly contract: Contract;
  private readonly networkPassphrase: string;
  private readonly verifierKeypair: Keypair | null;
  private readonly readSourceAddress: string;
  private readonly pollIntervalMs: number;
  private readonly maxPollAttempts: number;

  constructor(
    config: Pick<
      ApiConfig,
      'stellarRpcUrl' | 'stellarNetworkPassphrase' | 'contractId' | 'verifierSecretKey'
    >,
    options: SorobanChainClientOptions = {},
  ) {
    this.server = new rpc.Server(config.stellarRpcUrl);
    this.contract = new Contract(config.contractId);
    this.networkPassphrase = config.stellarNetworkPassphrase;
    this.verifierKeypair = config.verifierSecretKey
      ? Keypair.fromSecret(config.verifierSecretKey)
      : null;
    this.readSourceAddress = this.verifierKeypair
      ? this.verifierKeypair.publicKey()
      : DEFAULT_READONLY_ACCOUNT;
    this.pollIntervalMs = options.pollIntervalMs ?? 1500;
    this.maxPollAttempts = options.maxPollAttempts ?? 25;
  }

  private async simulateRead(method: string, args: xdr.ScVal[]): Promise<unknown> {
    const dummySource = new Account(this.readSourceAddress, '0');
    const tx = new TransactionBuilder(dummySource, {
      fee: BASE_FEE,
      networkPassphrase: this.networkPassphrase,
    })
      .addOperation(this.contract.call(method, ...args))
      .setTimeout(30)
      .build();

    const sim = await this.server.simulateTransaction(tx);
    if (!rpc.Api.isSimulationSuccess(sim)) {
      throw new Error(`Soroban simulation failed for ${method}: ${sim.error}`);
    }
    if (!sim.result) {
      return null;
    }
    return scValToNative(sim.result.retval);
  }

  private async submitVerifierTx(
    method: string,
    args: xdr.ScVal[],
  ): Promise<{ txHash: string; returnValue: unknown }> {
    if (!this.verifierKeypair) {
      throw new Error('VERIFIER_SECRET_KEY is not configured; cannot sign on-chain verifier transaction');
    }

    const sourceAccount = await this.server.getAccount(this.verifierKeypair.publicKey());
    const tx = new TransactionBuilder(sourceAccount, {
      fee: BASE_FEE,
      networkPassphrase: this.networkPassphrase,
    })
      .addOperation(this.contract.call(method, ...args))
      .setTimeout(60)
      .build();

    const prepared = await this.server.prepareTransaction(tx);
    prepared.sign(this.verifierKeypair);

    const sendResponse = await this.server.sendTransaction(prepared);
    if (sendResponse.status === 'ERROR') {
      const detail = sendResponse.errorResult
        ? sendResponse.errorResult.toXDR('base64')
        : 'unknown error';
      throw new Error(`Soroban sendTransaction ERROR for ${method}: ${detail}`);
    }

    const txHash = sendResponse.hash;

    for (let attempt = 0; attempt < this.maxPollAttempts; attempt += 1) {
      const status = await this.server.getTransaction(txHash);
      if (status.status === rpc.Api.GetTransactionStatus.SUCCESS) {
        const returnValue = status.returnValue ? scValToNative(status.returnValue) : null;
        return { txHash, returnValue };
      }
      if (status.status === rpc.Api.GetTransactionStatus.FAILED) {
        throw new Error(`Soroban transaction FAILED for ${method} (tx=${txHash})`);
      }
      await delay(this.pollIntervalMs);
    }

    throw new Error(`Timed out waiting for Soroban transaction confirmation for ${method} (tx=${txHash})`);
  }

  async getRound(roundId: string): Promise<OnChainRound | null> {
    const raw = await this.simulateRead('get_round', [
      nativeToScVal(BigInt(roundId), { type: 'u64' }),
    ]);
    if (raw === null || raw === undefined) return null;
    const obj = raw as Record<string, unknown>;
    return {
      id: String(obj.id),
      player: String(obj.player),
      token: String(obj.token),
      stake: BigInt(obj.stake as string | number | bigint),
      maxPayout: BigInt(obj.max_payout as string | number | bigint),
      createdAt: Number(obj.created_at),
      status: parseRoundStatus(obj.status),
      score: Number(obj.score),
      payout: BigInt(obj.payout as string | number | bigint),
      resolvedAt: Number(obj.resolved_at),
    };
  }

  async getCommitment(roundId: string): Promise<string | null> {
    const raw = await this.simulateRead('get_commitment', [
      nativeToScVal(BigInt(roundId), { type: 'u64' }),
    ]);
    return toHexBytes32(raw);
  }

  async getOwed(player: string, token: string): Promise<bigint> {
    const raw = await this.simulateRead('get_owed', [
      new Address(player).toScVal(),
      new Address(token).toScVal(),
    ]);
    if (raw === null || raw === undefined) return 0n;
    return BigInt(raw as string | number | bigint);
  }

  async commitRound(roundId: string, hashHex: string): Promise<{ txHash: string }> {
    if (!/^[0-9a-f]{64}$/.test(hashHex)) {
      throw new Error('Commitment hash must be 64 lowercase hex characters');
    }
    const { txHash } = await this.submitVerifierTx('commit_round', [
      nativeToScVal(BigInt(roundId), { type: 'u64' }),
      nativeToScVal(Buffer.from(hashHex, 'hex'), { type: 'bytes' }),
    ]);
    return { txHash };
  }

  async resolveRound(roundId: string, score: number): Promise<{ txHash: string; payout: bigint }> {
    const { txHash, returnValue } = await this.submitVerifierTx('resolve', [
      nativeToScVal(BigInt(roundId), { type: 'u64' }),
      nativeToScVal(score, { type: 'u32' }),
    ]);
    if (returnValue !== null && returnValue !== undefined) {
      return { txHash, payout: BigInt(returnValue as string | number | bigint) };
    }
    // If Soroban RPC omitted returnValue on a confirmed tx, read the authoritative payout from get_round.
    const confirmedRound = await this.getRound(roundId).catch(() => null);
    return { txHash, payout: confirmedRound ? confirmedRound.payout : 0n };
  }
}
