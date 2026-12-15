import {
  TESTNET_NATIVE_XLM_SAC_ID,
  makeDemoAccountAddress,
  makeDemoContractAddress,
} from '../lib/stellar';
import type { TriviaQuestion } from '../types/questar';

export interface DemoWallet {
  label: string;
  role: 'Sponsor' | 'Player' | 'Verifier';
  address: string;
}

export const DEMO_TOKENS = [
  {
    symbol: 'XLM',
    label: 'Testnet Native XLM (SAC)',
    decimals: 7,
    address: TESTNET_NATIVE_XLM_SAC_ID,
  },
  {
    symbol: 'USDC',
    label: 'Demo USDC (Mock SAC)',
    decimals: 7,
    address: makeDemoContractAddress(2),
  },
] as const;

export const DEMO_WALLETS: DemoWallet[] = [
  {
    label: 'Sponsor (Stellar Foundation)',
    role: 'Sponsor',
    address: makeDemoAccountAddress(10),
  },
  {
    label: 'Player 1 (Nova)',
    role: 'Player',
    address: makeDemoAccountAddress(21),
  },
  {
    label: 'Player 2 (Vega)',
    role: 'Player',
    address: makeDemoAccountAddress(22),
  },
  {
    label: 'Player 3 (Lyra)',
    role: 'Player',
    address: makeDemoAccountAddress(23),
  },
  {
    label: 'Backend Verifier',
    role: 'Verifier',
    address: makeDemoAccountAddress(99),
  },
];

export const DEFAULT_SPONSOR_ADDRESS = DEMO_WALLETS[0].address;
export const DEFAULT_VERIFIER_ADDRESS = DEMO_WALLETS[4].address;

export interface SeedQuestSpec {
  title: string;
  description: string;
  tokenSymbol: string;
  tokenAddress: string;
  tokenDecimals: number;
  rewardPerPass: bigint;
  maxWinners: number;
  passThreshold: number;
  deadlineOffsetSeconds: number;
  questions: TriviaQuestion[];
  answerKey: string[];
  salt: string;
}

export const SEED_QUESTS: SeedQuestSpec[] = [
  {
    title: 'Stellar Protocol 30 & Soroban Mastery (10 Questions)',
    description:
      'Test your knowledge of Soroban, SDF, XLM, ledger close time, trustlines, SEP-53 message signing, and Stellar Protocol 30 (Bell) features.',
    tokenSymbol: 'XLM',
    tokenAddress: DEMO_TOKENS[0].address,
    tokenDecimals: 7,
    rewardPerPass: 250_000_000n, // 25 XLM
    maxWinners: 3,
    passThreshold: 70,
    deadlineOffsetSeconds: 7_200,
    questions: [
      {
        id: 'q1',
        prompt:
          'Which Rust compilation target is required for Soroban smart contracts on Stellar Protocol 30?',
        options: [
          'A: wasm32-unknown-unknown',
          'B: wasm32v1-none',
          'C: wasm64-unknown-emscripten',
          'D: x86_64-unknown-none',
        ],
      },
      {
        id: 'q2',
        prompt: 'What is the Stellar Development Foundation (SDF)?',
        options: [
          'A: A non-profit organization that supports the development and growth of the Stellar network',
          'B: A centralized mining pool that produces every Stellar ledger',
          'C: A commercial custodian bank that holds all user XLM',
          'D: A layer-2 rollup operator built on Ethereum',
        ],
      },
      {
        id: 'q3',
        prompt:
          "What is the smallest indivisible unit of Stellar's native asset XLM?",
        options: [
          'A: 1 wei (10^-18 XLM)',
          'B: 1 satoshi (10^-8 XLM)',
          'C: 1 stroop (10^-7 XLM)',
          'D: 1 lamport (10^-9 XLM)',
        ],
      },
      {
        id: 'q4',
        prompt:
          'Approximately how fast does a ledger close with deterministic finality on Stellar?',
        options: [
          'A: Every 10 minutes',
          'B: Roughly every 5 to 6 seconds',
          'C: Every 24 hours',
          'D: Every 60 seconds with probabilistic confirmation',
        ],
      },
      {
        id: 'q5',
        prompt:
          'Why must a classic Stellar account establish a trustline before receiving a non-native asset?',
        options: [
          'A: To explicitly opt in to holding that specific issued asset and prevent unsolicited asset spam',
          'B: To stake collateral with validators before submitting any transaction',
          'C: To convert XLM into an ERC-20 wrapped token',
          'D: To disable multi-signature support on the account',
        ],
      },
      {
        id: 'q6',
        prompt:
          'What domain-separating UTF-8 prefix does SEP-53 prepend before hashing an arbitrary message for Ed25519 signing?',
        options: [
          'A: "Ethereum Signed Message:\\n"',
          'B: "Soroban Auth Entry:\\n"',
          'C: "SEP-10 Challenge:\\n"',
          'D: "Stellar Signed Message:\\n"',
        ],
      },
      {
        id: 'q7',
        prompt:
          'In Stellar Protocol 30 (CAP-0084), what StrKey prefix identifies a muxed Soroban contract address carrying a 64-bit ID?',
        options: ['A: G', 'B: M', 'C: W', 'D: S'],
      },
      {
        id: 'q8',
        prompt:
          'Which NIST post-quantum signature algorithm did Stellar Protocol 30 (CAP-0087) add as native Soroban host functions?',
        options: [
          'A: RSA-4096',
          'B: ML-DSA (Module-Lattice-Based Digital Signature Algorithm)',
          'C: Secp256k1',
          'D: BLS12-381',
        ],
      },
      {
        id: 'q9',
        prompt:
          'What timestamp upgrade did CAP-0088 introduce in Stellar Protocol 30 for ledger close times?',
        options: [
          'A: Millisecond-resolution ledger close timestamps',
          'B: Removal of timestamps from ledger headers',
          'C: 1-hour epoch buckets instead of per-ledger times',
          'D: Client-supplied block timestamps',
        ],
      },
      {
        id: 'q10',
        prompt:
          'How does a Soroban contract enforce authorization from a caller such as a sponsor or player?',
        options: [
          'A: Reading tx.origin from a global register',
          'B: Checking a hardcoded admin password string',
          'C: Calling address.require_auth() on the authorizing Address',
          'D: Relying on HTTP Basic Auth headers',
        ],
      },
    ],
    answerKey: ['B', 'A', 'C', 'B', 'A', 'D', 'C', 'B', 'A', 'C'],
    salt: 'full-orbit-soroban-p30-salt',
  },
];
