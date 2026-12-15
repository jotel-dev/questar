import {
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
    label: 'Testnet XLM (SAC)',
    decimals: 7,
    address: makeDemoContractAddress(1),
  },
  {
    symbol: 'USDC',
    label: 'Testnet USDC (SAC)',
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
    title: 'Soroban Protocol 30 Fundamentals',
    description:
      'Test your knowledge of Stellar smart contracts, authorization, storage TTLs, and Soroban token standards.',
    tokenSymbol: 'XLM',
    tokenAddress: DEMO_TOKENS[0].address,
    tokenDecimals: 7,
    rewardPerPass: 250_000_000n, // 25 XLM
    maxWinners: 2,
    passThreshold: 75,
    deadlineOffsetSeconds: 7_200, // 2 hours in the future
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
        prompt:
          'How does Soroban enforce caller authorization inside a contract function?',
        options: [
          'A: Reading msg.sender from a global variable',
          'B: Calling address.require_auth() on each authorizing Address',
          'C: Checking tx.origin against an allowlist',
          'D: Verifying raw ECDSA signatures manually on every call',
        ],
      },
      {
        id: 'q3',
        prompt:
          'Which macro replaces the deprecated env.events().publish() API in soroban-sdk 30?',
        options: [
          'A: #[contractlog]',
          'B: #[sorobanevent]',
          'C: #[contractevent]',
          'D: #[emit_event]',
        ],
      },
      {
        id: 'q4',
        prompt:
          'What prevents a sponsor reclaim() from draining rewards already earned by passing players in Questar?',
        options: [
          'A: Passing scores reserve rewards in unclaimed_owed, leaving only uncommitted remaining_pool reclaimable',
          'B: Reclaim is permanently disabled once any player submits',
          'C: Players must stake collateral to lock the pool',
          'D: Funds are held in an off-chain custodian wallet',
        ],
      },
    ],
    answerKey: ['B', 'B', 'C', 'A'],
    salt: 'full-orbit-soroban-p30-salt',
  },
  {
    title: 'Stellar Consensus & SAC Deep Dive',
    description:
      'Explore Federated Byzantine Agreement, Stellar Asset Contracts, and commit-reveal fairness.',
    tokenSymbol: 'USDC',
    tokenAddress: DEMO_TOKENS[1].address,
    tokenDecimals: 7,
    rewardPerPass: 100_000_000n, // 10 USDC
    maxWinners: 3,
    passThreshold: 67,
    deadlineOffsetSeconds: 300, // short window for testing deadline/reveal/reclaim
    questions: [
      {
        id: 's1',
        prompt:
          'What consensus mechanism secures the Stellar network?',
        options: [
          'A: Proof of Work (Nakamoto)',
          'B: Delegated Proof of Stake',
          'C: Stellar Consensus Protocol (Federated Byzantine Agreement)',
          'D: Proof of Authority with a single sequencer',
        ],
      },
      {
        id: 's2',
        prompt:
          'What does a Stellar Asset Contract (SAC) allow classic Stellar assets to do?',
        options: [
          'A: Be wrapped and interacted with natively by Soroban smart contracts',
          'B: Bypass ledger fees permanently',
          'C: Execute arbitrary off-chain HTTP requests',
          'D: Mint unlimited supply without an issuer',
        ],
      },
      {
        id: 's3',
        prompt:
          'How does Questar prove the answer key was not altered after players submitted?',
        options: [
          'A: Publishing plaintext answers on-chain before the quiz starts',
          'B: Checking sha256(answers || salt) == answer_commit on reveal() after the deadline',
          'C: Requiring every player to co-sign the answer key',
          'D: Relying on off-chain screenshots',
        ],
      },
    ],
    answerKey: ['C', 'A', 'B'],
    salt: 'full-orbit-sac-reveal-salt',
  },
];
