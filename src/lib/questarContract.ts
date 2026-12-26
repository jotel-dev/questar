import {
  Account,
  Address,
  BASE_FEE,
  Contract,
  TransactionBuilder,
  nativeToScVal,
  rpc,
  scValToNative,
  xdr,
} from '@stellar/stellar-sdk';

export const DEFAULT_STELLAR_RPC_URL = 'https://soroban-testnet.stellar.org';
export const DEFAULT_NETWORK_PASSPHRASE = 'Test SDF Network ; September 2015';
export const DEFAULT_QUESTAR_CONTRACT_ID =
  'CAPO6ZZKK3AKTUBQ7K7CCA64CWYCDWAJHUDSPRXWJ5LTGMQEQ5ADZXUF';
export const DEFAULT_XLM_SAC_ID =
  'CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC';
export const DEFAULT_READONLY_ACCOUNT =
  'GDTYOAJRCPQE6SHHXP4XIDDLOVHGNA3IJTGS7FJVOI44MPIYIYWGQOEX';

export const TIMEOUT_SECONDS = 7_200;
export const STROOPS_PER_XLM = 10_000_000n;
export const QUESTIONS_PER_ROUND = 10;

export type RoundStatus = 'Open' | 'Resolved' | 'TimedOut';

export interface ContractConfig {
  admin: string;
  verifier: string;
  timeoutSeconds: number;
}

export interface TokenConfig {
  allowed: boolean;
  minStake: bigint;
  maxStake: bigint;
}

export interface TokenAccounting {
  pool: bigint;
  locked: bigint;
  owed: bigint;
}

export interface OnChainRound {
  id: string;
  player: string;
  token: string;
  stake: bigint;
  maxPayout: bigint;
  createdAt: number;
  status: RoundStatus;
  score: number;
  payout: bigint;
  resolvedAt: number;
}

export interface PublicQuestion {
  id: string;
  prompt: string;
  options: [string, string, string, string];
}

export interface RevealData {
  roundId: string;
  questions: PublicQuestion[];
  answers: number[];
  salt: string;
  canonicalJson: string;
  commitmentHash: string;
}

export interface CommitmentVerificationResult {
  verified: boolean;
  computedHash: string;
  onChainHash: string | null;
  canonicalMatchesFields: boolean;
  reason: string;
}

export interface TimeoutState {
  eligible: boolean;
  remainingSeconds: number;
  timeoutAt: number;
  label: string;
}

export interface QuestarClientConfig {
  rpcUrl: string;
  networkPassphrase: string;
  contractId: string;
  xlmSacId: string;
}

export type SignTransactionFn = (
  xdrString: string,
  address: string,
  networkPassphrase: string,
) => Promise<string>;

export function getQuestarClientConfig(): QuestarClientConfig {
  const env: Partial<ImportMetaEnv> =
    typeof import.meta !== 'undefined' && import.meta.env ? import.meta.env : {};
  return {
    rpcUrl: env.VITE_STELLAR_RPC_URL?.trim() || DEFAULT_STELLAR_RPC_URL,
    networkPassphrase:
      env.VITE_STELLAR_NETWORK_PASSPHRASE?.trim() || DEFAULT_NETWORK_PASSPHRASE,
    contractId: env.VITE_QUESTAR_CONTRACT_ID?.trim() || DEFAULT_QUESTAR_CONTRACT_ID,
    xlmSacId: env.VITE_XLM_SAC_ID?.trim() || DEFAULT_XLM_SAC_ID,
  };
}

export function explorerTxUrl(txHash: string): string {
  return `https://stellar.expert/explorer/testnet/tx/${encodeURIComponent(txHash)}`;
}

export function explorerContractUrl(contractId: string): string {
  return `https://stellar.expert/explorer/testnet/contract/${encodeURIComponent(contractId)}`;
}

export function shortAddress(address: string): string {
  if (address.length <= 12) return address;
  return `${address.slice(0, 6)}...${address.slice(-6)}`;
}

export function formatXlm(stroops: bigint | string, maxDecimals = 2): string {
  const val = typeof stroops === 'string' ? BigInt(stroops) : stroops;
  const negative = val < 0n;
  const abs = negative ? -val : val;
  const whole = abs / STROOPS_PER_XLM;
  const frac = abs % STROOPS_PER_XLM;

  if (frac === 0n || maxDecimals <= 0) {
    return `${negative ? '-' : ''}${whole.toString()}`;
  }

  const fracPadded = frac.toString().padStart(7, '0').slice(0, maxDecimals).replace(/0+$/, '');
  if (!fracPadded) {
    return `${negative ? '-' : ''}${whole.toString()}`;
  }
  return `${negative ? '-' : ''}${whole.toString()}.${fracPadded}`;
}

export function parseXlmToStroops(raw: string): bigint | null {
  const trimmed = raw.trim();
  if (!/^\d+(\.\d{1,7})?$/.test(trimmed)) return null;
  const [wholePart, fracPart = ''] = trimmed.split('.');
  const paddedFrac = fracPart.padEnd(7, '0');
  const total = BigInt(wholePart!) * STROOPS_PER_XLM + BigInt(paddedFrac);
  return total > 0n ? total : null;
}

export function computePayoutStroops(stakeStroops: bigint, score: number): bigint {
  if (!Number.isInteger(score) || score < 0 || score > QUESTIONS_PER_ROUND) {
    throw new Error(`Invalid score: ${score}`);
  }
  if (score === 10) return stakeStroops * 2n;
  if (score === 8 || score === 9) return stakeStroops + stakeStroops / 2n;
  if (score === 7) return stakeStroops + stakeStroops / 5n;
  return 0n;
}

export function getMultiplierLabel(score: number): string {
  if (score === 10) return '2.0x';
  if (score === 8 || score === 9) return '1.5x';
  if (score === 7) return '1.2x';
  return '0.0x';
}

export interface ResolvedRoundPayoutLike {
  status: string;
  payoutStroops: string | null;
}

/**
 * Computes lifetime Total Won (in stroops) as the sum of payouts across all resolved rounds,
 * completely independent of whether those payouts have already been withdrawn.
 *
 * Uses the server's full-history `statsTotalWonStroops` aggregate when higher (e.g. >50 rounds),
 * and also sums the returned `rounds` list so resolved payouts are never displayed as 0 XLM
 * even if an aggregate field is missing or stale.
 */
export function computeTotalWonStroops(
  rounds: readonly ResolvedRoundPayoutLike[],
  statsTotalWonStroops?: string | null,
): bigint {
  let sumFromRounds = 0n;
  for (const round of rounds) {
    if (round.status === 'resolved' && round.payoutStroops && /^\d+$/.test(round.payoutStroops)) {
      sumFromRounds += BigInt(round.payoutStroops);
    }
  }
  const fromStats =
    statsTotalWonStroops && /^\d+$/.test(statsTotalWonStroops)
      ? BigInt(statsTotalWonStroops)
      : 0n;
  return fromStats > sumFromRounds ? fromStats : sumFromRounds;
}

export function validateStakeAmount(
  amountStroops: bigint | null,
  tokenConfig: TokenConfig | null,
  accounting: TokenAccounting | null,
  activeRoundId: string | null,
): string | null {
  if (activeRoundId) {
    return `You already have open Round #${activeRoundId}. Resume it or wait for its 2-hour timeout refund before staking again.`;
  }
  if (amountStroops === null || amountStroops <= 0n) {
    return 'Enter a valid XLM stake amount.';
  }
  if (tokenConfig) {
    if (!tokenConfig.allowed) {
      return 'New XLM stakes are currently paused by the contract admin.';
    }
    if (amountStroops < tokenConfig.minStake) {
      return `Minimum stake is ${formatXlm(tokenConfig.minStake)} XLM.`;
    }
    if (amountStroops > tokenConfig.maxStake) {
      return `Maximum stake is ${formatXlm(tokenConfig.maxStake)} XLM.`;
    }
  }
  if (accounting && accounting.pool < amountStroops) {
    return `House pool only has ${formatXlm(accounting.pool)} XLM free to back the 2.0x max payout reserve.`;
  }
  return null;
}

export function getTimeoutState(
  round: Pick<OnChainRound, 'status' | 'createdAt'>,
  nowSec: number,
): TimeoutState {
  const timeoutAt = round.createdAt + TIMEOUT_SECONDS;
  if (round.status !== 'Open') {
    return {
      eligible: false,
      remainingSeconds: 0,
      timeoutAt,
      label: round.status === 'Resolved' ? 'Resolved on-chain' : 'Timed out & refunded',
    };
  }
  const remaining = Math.max(0, timeoutAt - nowSec);
  if (remaining === 0) {
    return {
      eligible: true,
      remainingSeconds: 0,
      timeoutAt,
      label: 'Eligible for 100% timeout refund now',
    };
  }
  const hours = Math.floor(remaining / 3600);
  const mins = Math.floor((remaining % 3600) / 60);
  const secs = remaining % 60;
  const parts: string[] = [];
  if (hours > 0) parts.push(`${hours}h`);
  parts.push(`${mins}m`);
  parts.push(`${secs}s`);
  return {
    eligible: false,
    remainingSeconds: remaining,
    timeoutAt,
    label: `Timeout refund unlocks in ${parts.join(' ')}`,
  };
}

const CONTRACT_ERROR_MESSAGES: Record<number, string> = {
  1: 'Contract is not initialized.',
  2: 'XLM staking is currently disabled on the contract.',
  3: 'Invalid stake limits configured.',
  4: 'Amount must be greater than zero.',
  5: 'Stake is below the minimum XLM limit.',
  6: 'Stake exceeds the maximum XLM limit.',
  7: 'Invalid trivia score.',
  8: 'House liquidity pool does not have enough free XLM to reserve 2.0x max payout.',
  9: 'Round was not found on-chain.',
  10: 'Round has already been resolved or refunded.',
  11: 'Round passed the 7,200-second timeout and can no longer be resolved.',
  12: 'The 7,200-second (2-hour) timeout window has not elapsed yet.',
  13: 'You have no owed XLM balance to withdraw.',
  14: 'On-chain arithmetic overflow.',
  15: 'On-chain solvency invariant check failed.',
  16: 'You already have an open XLM round on-chain.',
  17: 'Round already has an on-chain commitment.',
  18: 'Round cannot be resolved before an on-chain commitment is recorded.',
};

export function mapContractError(err: unknown): string {
  let raw: string;
  if (err instanceof Error) {
    raw = err.message;
  } else if (typeof err === 'string') {
    raw = err;
  } else if (err && typeof err === 'object') {
    const obj = err as { message?: unknown; error?: { message?: unknown } };
    if (typeof obj.error?.message === 'string' && obj.error.message.trim()) {
      raw = obj.error.message.trim();
    } else if (typeof obj.message === 'string' && obj.message.trim()) {
      raw = obj.message.trim();
    } else {
      raw = String(err);
    }
  } else {
    raw = String(err);
  }

  const match = /Error\(Contract,\s*#(\d+)\)/.exec(raw);
  if (match?.[1]) {
    const code = Number.parseInt(match[1], 10);
    if (CONTRACT_ERROR_MESSAGES[code]) {
      return `${CONTRACT_ERROR_MESSAGES[code]} (Contract #${code})`;
    }
  }
  if (/insufficient (?:funds|balance)|underfunded|balance.*too (?:small|low)|tx_insufficient_balance/i.test(raw)) {
    return 'Your wallet needs more test XLM for this stake and network fees. Choose a smaller stake or fund your Testnet wallet.';
  }
  if (err instanceof Error && err.name === 'WalletError') return err.message;
  if (!/Transaction rejected by Soroban RPC/i.test(raw) && /User declined|rejected|cancelled|closed the modal/i.test(raw)) {
    return 'Wallet request was cancelled or rejected in your wallet.';
  }
  if (/Account not found/i.test(raw)) {
    return 'Testnet account is not funded yet. Fund your address with Stellar Testnet Friendbot first.';
  }
  return raw;
}

/**
 * Computes lowercase 64-char hex SHA-256 of UTF-8 text using Web Crypto (`crypto.subtle`).
 */
export async function sha256Hex(text: string): Promise<string> {
  const bytes = new TextEncoder().encode(text);
  const digest = await globalThis.crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

/**
 * Rebuilds the exact v1 canonical JSON string documented in README.md and docs/STAKING-DEPLOYMENT.md.
 */
export function buildCanonicalCommitmentJson(input: {
  roundId: string;
  questions: readonly PublicQuestion[];
  answers: readonly number[];
  salt: string;
}): string {
  const payload = {
    v: 1,
    round_id: input.roundId,
    questions: input.questions.map((q) => ({
      id: q.id,
      prompt: q.prompt,
      options: [q.options[0], q.options[1], q.options[2], q.options[3]],
    })),
    answers: [...input.answers],
    salt: input.salt,
  };
  return JSON.stringify(payload);
}

/**
 * Independently verifies in the browser that:
 * 1. The structured reveal fields (`roundId`, `questions`, `answers`, `salt`) serialize to `reveal.canonicalJson`.
 * 2. `SHA-256(UTF-8(reveal.canonicalJson))` matches `reveal.commitmentHash`.
 * 3. That exact hash equals `get_commitment(round_id)` fetched directly from the Stellar Testnet contract.
 */
export async function verifyRevealCommitment(
  reveal: RevealData,
  onChainCommitmentHex: string | null,
): Promise<CommitmentVerificationResult> {
  const rebuiltCanonical = buildCanonicalCommitmentJson({
    roundId: reveal.roundId,
    questions: reveal.questions,
    answers: reveal.answers,
    salt: reveal.salt,
  });
  const canonicalMatchesFields = rebuiltCanonical === reveal.canonicalJson;
  const computedHash = await sha256Hex(reveal.canonicalJson);
  const normalizedOnChain = onChainCommitmentHex ? onChainCommitmentHex.toLowerCase() : null;

  if (!normalizedOnChain) {
    return {
      verified: false,
      computedHash,
      onChainHash: null,
      canonicalMatchesFields,
      reason: 'No on-chain commitment was found for this round.',
    };
  }
  if (!canonicalMatchesFields) {
    return {
      verified: false,
      computedHash,
      onChainHash: normalizedOnChain,
      canonicalMatchesFields: false,
      reason: 'Reveal fields do not match the canonical JSON payload.',
    };
  }
  if (computedHash !== reveal.commitmentHash.toLowerCase()) {
    return {
      verified: false,
      computedHash,
      onChainHash: normalizedOnChain,
      canonicalMatchesFields: true,
      reason: 'Recomputed SHA-256 hash does not match the API commitmentHash.',
    };
  }
  if (computedHash !== normalizedOnChain) {
    return {
      verified: false,
      computedHash,
      onChainHash: normalizedOnChain,
      canonicalMatchesFields: true,
      reason: 'Recomputed SHA-256 hash does NOT match the on-chain get_commitment hash.',
    };
  }

  return {
    verified: true,
    computedHash,
    onChainHash: normalizedOnChain,
    canonicalMatchesFields: true,
    reason: 'Verified: browser SHA-256 matches the immutable on-chain commitment.',
  };
}

function parseRoundStatus(raw: unknown): RoundStatus {
  if (typeof raw === 'number' || typeof raw === 'bigint') {
    const n = Number(raw);
    if (n === 0) return 'Open';
    if (n === 1) return 'Resolved';
    if (n === 2) return 'TimedOut';
  }
  if (raw === 'Open' || raw === 'Resolved' || raw === 'TimedOut') return raw;
  if (Array.isArray(raw) && (raw[0] === 'Open' || raw[0] === 'Resolved' || raw[0] === 'TimedOut')) {
    return raw[0];
  }
  throw new Error(`Unexpected on-chain RoundStatus: ${JSON.stringify(raw)}`);
}

function bytesToHex32(raw: unknown): string | null {
  if (raw === null || raw === undefined) return null;
  if (raw instanceof Uint8Array) {
    const hex = Array.from(raw)
      .map((b) => b.toString(16).padStart(2, '0'))
      .join('');
    return /^[0-9a-f]{64}$/.test(hex) ? hex : null;
  }
  if (typeof raw === 'string' && /^[0-9a-fA-F]{64}$/.test(raw)) {
    return raw.toLowerCase();
  }
  return null;
}

export class QuestarContractClient {
  private readonly server: rpc.Server;
  private readonly contract: Contract;
  private readonly xlmSacContract: Contract;
  readonly config: QuestarClientConfig;

  constructor(config: QuestarClientConfig = getQuestarClientConfig()) {
    this.config = config;
    this.server = new rpc.Server(config.rpcUrl);
    this.contract = new Contract(config.contractId);
    this.xlmSacContract = new Contract(config.xlmSacId);
  }

  private async simulateRead(
    contract: Contract,
    method: string,
    args: xdr.ScVal[],
    sourceAddress: string = DEFAULT_READONLY_ACCOUNT,
  ): Promise<unknown> {
    const source = new Account(sourceAddress, '0');
    const tx = new TransactionBuilder(source, {
      fee: BASE_FEE,
      networkPassphrase: this.config.networkPassphrase,
    })
      .addOperation(contract.call(method, ...args))
      .setTimeout(30)
      .build();

    const sim = await this.server.simulateTransaction(tx);
    if (!rpc.Api.isSimulationSuccess(sim)) {
      throw new Error(sim.error || `Simulation failed for ${method}`);
    }
    return sim.result ? scValToNative(sim.result.retval) : null;
  }

  private async submitSignedCall(
    player: string,
    signTransaction: SignTransactionFn,
    method: string,
    args: xdr.ScVal[],
  ): Promise<{ txHash: string; returnValue: unknown }> {
    const account = await this.server.getAccount(player);
    const tx = new TransactionBuilder(account, {
      fee: BASE_FEE,
      networkPassphrase: this.config.networkPassphrase,
    })
      .addOperation(this.contract.call(method, ...args))
      .setTimeout(90)
      .build();

    const prepared = await this.server.prepareTransaction(tx);
    const signedXdr = await signTransaction(
      prepared.toXDR(),
      player,
      this.config.networkPassphrase,
    );
    const signedTx = TransactionBuilder.fromXDR(signedXdr, this.config.networkPassphrase);

    const sendResp = await this.server.sendTransaction(signedTx);
    if (sendResp.status === 'ERROR') {
      if (sendResp.errorResult?.result.type === 'txInsufficientBalance') {
        throw new Error('Insufficient balance for the transaction and fees.');
      }
      throw new Error(
        `Transaction rejected by Soroban RPC (${method}): ${sendResp.errorResult ? sendResp.errorResult.toXDR('base64') : 'unknown error'}`,
      );
    }

    const txHash = sendResp.hash;
    for (let i = 0; i < 30; i += 1) {
      const status = await this.server.getTransaction(txHash);
      if (status.status === rpc.Api.GetTransactionStatus.SUCCESS) {
        return {
          txHash,
          returnValue: status.returnValue ? scValToNative(status.returnValue) : null,
        };
      }
      if (status.status === rpc.Api.GetTransactionStatus.FAILED) {
        throw new Error(`Transaction failed on-chain (${txHash})`);
      }
      await new Promise((r) => setTimeout(r, 1500));
    }

    throw new Error(`Timed out waiting for transaction confirmation (${txHash})`);
  }

  async getConfig(): Promise<ContractConfig> {
    const raw = (await this.simulateRead(this.contract, 'get_config', [])) as Record<
      string,
      unknown
    >;
    return {
      admin: String(raw.admin),
      verifier: String(raw.verifier),
      timeoutSeconds: Number(raw.timeout_seconds),
    };
  }

  async getTokenConfig(): Promise<TokenConfig | null> {
    const raw = (await this.simulateRead(this.contract, 'get_token_config', [
      new Address(this.config.xlmSacId).toScVal(),
    ])) as Record<string, unknown> | null;
    if (!raw) return null;
    return {
      allowed: Boolean(raw.allowed),
      minStake: BigInt(raw.min_stake as string | number | bigint),
      maxStake: BigInt(raw.max_stake as string | number | bigint),
    };
  }

  async getAccounting(): Promise<TokenAccounting> {
    const raw = (await this.simulateRead(this.contract, 'get_accounting', [
      new Address(this.config.xlmSacId).toScVal(),
    ])) as Record<string, unknown>;
    return {
      pool: BigInt(raw.pool as string | number | bigint),
      locked: BigInt(raw.locked as string | number | bigint),
      owed: BigInt(raw.owed as string | number | bigint),
    };
  }

  async getRound(roundId: string): Promise<OnChainRound | null> {
    const raw = (await this.simulateRead(this.contract, 'get_round', [
      nativeToScVal(BigInt(roundId), { type: 'u64' }),
    ])) as Record<string, unknown> | null;
    if (!raw) return null;
    return {
      id: String(raw.id),
      player: String(raw.player),
      token: String(raw.token),
      stake: BigInt(raw.stake as string | number | bigint),
      maxPayout: BigInt(raw.max_payout as string | number | bigint),
      createdAt: Number(raw.created_at),
      status: parseRoundStatus(raw.status),
      score: Number(raw.score),
      payout: BigInt(raw.payout as string | number | bigint),
      resolvedAt: Number(raw.resolved_at),
    };
  }

  async getCommitment(roundId: string): Promise<string | null> {
    const raw = await this.simulateRead(this.contract, 'get_commitment', [
      nativeToScVal(BigInt(roundId), { type: 'u64' }),
    ]);
    return bytesToHex32(raw);
  }

  async getOwed(player: string): Promise<bigint> {
    const raw = await this.simulateRead(
      this.contract,
      'get_owed',
      [new Address(player).toScVal(), new Address(this.config.xlmSacId).toScVal()],
      player,
    );
    return raw !== null && raw !== undefined ? BigInt(raw as string | number | bigint) : 0n;
  }

  async getActiveRound(player: string): Promise<string | null> {
    const raw = await this.simulateRead(
      this.contract,
      'get_active_round',
      [new Address(player).toScVal(), new Address(this.config.xlmSacId).toScVal()],
      player,
    );
    return raw !== null && raw !== undefined ? String(raw) : null;
  }

  async getXlmBalance(player: string): Promise<bigint> {
    const raw = await this.simulateRead(
      this.xlmSacContract,
      'balance',
      [new Address(player).toScVal()],
      player,
    );
    return raw !== null && raw !== undefined ? BigInt(raw as string | number | bigint) : 0n;
  }

  async stake(
    player: string,
    amountStroops: bigint,
    signTransaction: SignTransactionFn,
  ): Promise<{ roundId: string; txHash: string }> {
    const { txHash, returnValue } = await this.submitSignedCall(
      player,
      signTransaction,
      'stake',
      [
        new Address(player).toScVal(),
        new Address(this.config.xlmSacId).toScVal(),
        nativeToScVal(amountStroops, { type: 'i128' }),
      ],
    );
    return {
      roundId: String(returnValue),
      txHash,
    };
  }

  async withdraw(
    player: string,
    signTransaction: SignTransactionFn,
  ): Promise<{ amountStroops: bigint; txHash: string }> {
    const { txHash, returnValue } = await this.submitSignedCall(
      player,
      signTransaction,
      'withdraw',
      [new Address(player).toScVal(), new Address(this.config.xlmSacId).toScVal()],
    );
    return {
      amountStroops:
        returnValue !== null && returnValue !== undefined
          ? BigInt(returnValue as string | number | bigint)
          : 0n,
      txHash,
    };
  }

  async claimTimeout(
    player: string,
    roundId: string,
    signTransaction: SignTransactionFn,
  ): Promise<{ refundStroops: bigint; txHash: string }> {
    const { txHash, returnValue } = await this.submitSignedCall(
      player,
      signTransaction,
      'claim_timeout',
      [nativeToScVal(BigInt(roundId), { type: 'u64' })],
    );
    return {
      refundStroops:
        returnValue !== null && returnValue !== undefined
          ? BigInt(returnValue as string | number | bigint)
          : 0n,
      txHash,
    };
  }
}

export const questarContract = new QuestarContractClient();
