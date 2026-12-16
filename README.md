# Questar — Stake. Play. Win.

> **Non-custodial Web3 skill-gaming trivia on [Stellar](https://stellar.org)** (in active development for the Dec 14–29, 2026 hackathon window). Players stake XLM or USDC, answer 10 timed trivia questions, and claim progressive payouts directly from a **Soroban smart contract**.

> **Status (Phase 3 — Testnet Deployment Complete):** The fresh Soroban staking contract (`contracts/questar/`) is deployed on Stellar Testnet as alias `questar-staking` (`CB5BHIW2G27PP3XW6OHNT3B7IX6DCCVCQOPPKYNT7DNHLPZ5FPNDQDJA`), funded with XLM liquidity, and smoke-tested on-chain (`stake -> resolve -> withdraw`). The Testnet USDC token is configured on-chain with a trustline ready on the admin account, but the **USDC pool is currently unfunded**. The earlier working **sponsor-funded commit-reveal quest** prototype (built Dec 15–16, 2026) is preserved intact under [`archive/`](archive/). Fastify API (Phase 4) and TypeScript frontend (Phase 5) components are marked **Planned** below.

---

> **Security & Testnet Notice:** Questar targets the **Stellar Testnet** only for testing, evaluation, and demonstration purposes. All smart contracts (archived and current) are **unaudited** — do not use real mainnet funds. No private keys or secrets (`S...`) are ever stored or committed to this repository.

---

## Overview

**Questar** is a non-custodial decentralized trivia platform on Stellar. Players stake **XLM** or **USDC**, choose from four categories (**Mathematics**, **Geography**, **History**, **General Knowledge**), and answer 10 timed questions to earn progressive payouts funded by an on-chain house liquidity pool.

### Highlights (Current & Planned)

- **Soroban Staking Contract (Implemented — `contracts/questar/`):**
  - Atomic `__constructor(admin, verifier)` prevents initialization front-running.
  - Admin-configured per-token `[min_stake, max_stake]` bounds plus a limit of one open round per `(player, token)` (cleared on `resolve` and `claim_timeout`) cap how much a single wallet can reserve at once; note that an attacker using many wallets can still reserve the pool.
  - Disabling a token via `set_token_allowed(token, false)` blocks **new stakes only**; `resolve`, `withdraw`, `claim_timeout`, and `withdraw_pool` remain operational.
  - Each open round reserves its full `2.0x` maximum payout in `locked` (`stake` + `1.0x` house reserve from `pool`) and releases any unused reserve back to `pool` on `resolve(round_id, score)` or `claim_timeout(round_id)`.
  - Mutually exclusive terminal states (`Open -> Resolved | TimedOut`), strict rejection of `resolve` at or after the 7,200-second timeout, and 100% stake refund via `claim_timeout` at or after 7,200 seconds.
  - Donation-safe per-token solvency invariant enforced on every token-mutating entrypoint:
    $$\text{Contract Balance} \ge \text{pool} + \text{locked} + \text{owed}$$
  - Automatic TTL extensions for instance storage, rounds, active-round locks, token accounting, and `PlayerOwed` entries so funds do not get stuck behind archived ledger entries.
- **Repository & Tooling (Implemented):** MIT [`LICENSE`](LICENSE), environment template [`.env.example`](.env.example), unified local dev orchestrator [`scripts/dev-runner.js`](scripts/dev-runner.js) (API on port `3001`, frontend on port `5173`), and preserved earlier sponsor-quest prototype in [`archive/`](archive/).
- **Non-Custodial Auth & Session Signing (Planned — Phase 4 & 5):** Freighter SEP-53 message signing with single-use nonces and 15-minute HMAC session tokens. Player secret keys (`S...`) are never requested or stored.
- **Dual Database Backend & Anti-Cheat Settlement (Planned — Phase 4):** Fastify 5 + TypeScript API in `apps/api/` using embedded **PGlite** locally and PostgreSQL via `DATABASE_URL` in production, with a settlement worker queue and retry sweeper.
  - **Submission Deadline & Timeout Fairness Rule (Phase 4 Requirement):** Once questions are served for a round, the backend sets a submission deadline well inside 7,200 seconds. If the player does not submit before that deadline, the retry sweeper resolves the round on-chain with `score = 0`, retrying until it succeeds. Players retain the on-chain 7,200-second `claim_timeout` refund for rounds that were never served questions — and if the backend is down past the 7,200-second timeout, players can still claim their 100% stake refund directly on-chain.
- **TypeScript Frontend (Planned — Phase 5):** Vite + React 19 + TypeScript application under `src/` with `src/lib/questarContract.ts` for Soroban RPC, Freighter signing, and timeout recovery.

---

## Game Modes & Payouts

| Game Mode | Mechanics | Status |
| :--- | :--- | :--- |
| **Stake & Win** | Pick XLM or USDC, category (Mathematics, Geography, History, General Knowledge), and stake amount; answer 10 timed questions. | Contract implemented (Phase 2); API & UI planned (Phase 4–5) |
| **Daily Challenge** | Synchronized set of 10 daily questions competing on a global leaderboard. | Planned (Phase 4–5) |
| **Practice Mode** | Free-play mode with no wallet popups or on-chain transactions. | Planned (Phase 5) |

### Payout Multipliers *(Implemented On-Chain in `contracts/questar/`)*

| Final Score (out of 10) | Payout Multiplier | Outcome |
| :--- | :--- | :--- |
| **10 / 10** | **2.0x** | Double your stake |
| **8 – 9 / 10** | **1.5x** | +50% net profit |
| **7 / 10** | **1.2x** | +20% net profit |
| **0 – 6 / 10** | **0.0x** | Stake retained in house liquidity pool |

---

## System Architecture *(End-to-End Target; Contract Implemented, API & UI Planned)*

```mermaid
sequenceDiagram
    autonumber
    actor Player as Player (Freighter Wallet)
    participant UI as Vite Frontend (React 19 + TS, :5173)
    participant API as Fastify API (:3001)
    participant DB as Database (PGlite / PostgreSQL)
    participant Contract as QuestarContract (Soroban Testnet)

    Note over Player,UI: 1. Stake & Session Auth
    Player->>Contract: stake(player, token, amount) [Freighter]
    Contract-->>Player: RoundOpened (round_id, reserves 2.0x max_payout)
    Player->>API: GET /api/challenge?address=G...
    API-->>Player: Single-use nonce
    Player->>Player: Sign nonce via Freighter (SEP-53)
    Player->>API: POST /api/session (address, nonce, signature)
    API-->>Player: 15-min HMAC session token

    Note over Player,API: 2. Off-Chain Gameplay & Scoring
    Player->>API: POST /api/round-questions [Bearer token, round_id]
    API->>DB: Bind round, set submission deadline (< 7,200s), fetch 10 questions
    API-->>Player: 10 trivia questions (answers hidden)
    Player->>API: POST /api/verify-round [Bearer token, round_id, answers]
    API->>API: Score once against server-side answer keys

    Note over API,Contract: 3. Settlement Queue & Sweeper
    API->>Contract: resolve(round_id, score) [Verifier signer, before 7,200s]
    Contract->>Contract: Release unused reserve to pool, credit owed
    Contract-->>API: RoundResolved
    API-->>Player: Final score, payout status & tx link

    Note over Player,Contract: 4. Withdrawal or Timeout Recovery
    Player->>Contract: withdraw(player, token) [Freighter]
    Contract->>Player: Transfer owed payout
    Note over Player,Contract: If unresolved at >= 7,200s: claim_timeout(round_id) refunds 100% of stake
```

---

## Repository Layout

Only files and directories that currently exist in this repository are listed below:

```text
questar/
├── archive/                        # Earlier sponsor-funded commit-reveal prototype (preserved intact)
│   ├── Cargo.toml                  # Standalone Cargo workspace for the archived contract
│   ├── contracts/questar/          # Archived Soroban sponsor-quest contract & 19 tests
│   ├── packages/questar-bindings/  # Generated TypeScript bindings for the archived contract
│   ├── verifier/                   # Archived Express 5 + libSQL/Turso verifier & 8 tests
│   └── web/                        # Archived Vite + React 19 + TS frontend & 4 Vitest tests
├── contracts/
│   └── questar/                    # Soroban staking contract (Rust, soroban-sdk 30.0.0)
│       ├── Cargo.toml              # Contract crate manifest
│       └── src/
│           ├── lib.rs              # __constructor, stake, resolve, withdraw, claim_timeout, pool mgmt
│           ├── storage.rs          # Instance/persistent DataKey & TTL extension helpers
│           ├── types.rs            # Round, RoundStatus, TokenConfig, TokenAccounting, ContractConfig
│           ├── errors.rs           # Typed Soroban contract errors
│           ├── events.rs           # Contract events
│           └── test.rs             # 18 unit, auth, TTL, concurrency, and randomized invariant tests
├── docs/                           # Deployment & transaction records
│   ├── STAKING-DEPLOYMENT.md       # Testnet deployment, tx links & smoke test for questar-staking
│   ├── DEPLOY.md                   # Render + Vercel + Turso deployment guide (archived build)
│   ├── DEPLOYMENTS.md              # Testnet deployment record for the archived sponsor-quest contract
│   └── TX-TRAIL.md                 # On-chain Testnet transaction trail for the archived prototype
├── scripts/
│   ├── dev-runner.js               # Concurrent dev runner for apps/api (:3001) and frontend (:5173)
│   ├── e2e-testnet.ps1             # Stellar CLI E2E script for the archived sponsor-quest contract
│   └── seed-demo-quest.ps1         # Demo quest seeder for the archived sponsor-quest contract
├── Cargo.toml                      # Root Cargo workspace (builds contracts/questar; excludes archive/)
├── LICENSE                         # MIT License
├── README.md                       # Project documentation (updated after each phase)
├── package.json                    # Root npm scripts
├── render.yaml                     # Render blueprint (currently points to archive/verifier)
└── .env.example                    # Environment variable template (no secrets)
```

Planned directories to be added in upcoming phases:
- `apps/api/` — Fastify 5 + TypeScript API with PGlite/PostgreSQL, settlement queue, and retry sweeper (Phase 4)
- `src/` — Vite + React 19 + TypeScript frontend (`src/lib/questarContract.ts`, pages, components) (Phase 5)

---

## Quick Start

### Prerequisites

- **Node.js** `>= 20.0.0` and **npm** `>= 10.0.0`
- **Freighter Wallet** browser extension (Stellar Testnet)
- **Rust & Cargo** + **Stellar CLI** (for building, testing, and deploying the Soroban contract)

### Current Setup (Phase 3)

1. Copy the environment template (already pre-filled with the public Testnet contract ID):
   ```powershell
   Copy-Item .env.example .env
   ```
2. Run the Soroban staking contract tests and linter:
   ```powershell
   cargo test
   cargo clippy --all-targets -- -D warnings
   ```
3. *(Planned for Phases 4–5)* Once `apps/api` and `src/` are added, `npm run dev` will start the Fastify API on `http://localhost:3001` and the Vite frontend on `http://localhost:5173`.

---

## Testing

### Soroban Staking Contract (Current — `contracts/questar/`)

```powershell
# Run all 18 contract unit, auth, TTL, concurrency, and invariant tests
cargo test

# Run Clippy with warnings denied across all targets
cargo clippy --all-targets -- -D warnings
```

### Archived Prototype (`archive/`)

```powershell
cd archive ; cargo test ; cd ..
npm run archive:verifier:test
npm run archive:web:test
```

### Planned Test Commands (Phases 4 and 5)

- `npm --prefix apps/api test` (Vitest API integration & security tests — Phase 4)
- `npm test` (Vitest frontend & timeout recovery tests — Phase 5)

---

## Deployed Smart Contracts (Stellar Testnet)

> **Unaudited & Testnet Only:** Public contract IDs and explorer links only — no private keys or secrets are stored in this repository. Full deployment details, role addresses, and smoke-test transactions are recorded in [`docs/STAKING-DEPLOYMENT.md`](docs/STAKING-DEPLOYMENT.md).

| Component | Status | Contract ID / Explorer |
| :--- | :--- | :--- |
| **Questar Staking Contract (`questar-staking`)** | **Live (Testnet)** | `CB5BHIW2G27PP3XW6OHNT3B7IX6DCCVCQOPPKYNT7DNHLPZ5FPNDQDJA` — [Stellar Expert ↗](https://stellar.expert/explorer/testnet/contract/CB5BHIW2G27PP3XW6OHNT3B7IX6DCCVCQOPPKYNT7DNHLPZ5FPNDQDJA) |
| **Native XLM (Testnet SAC)** | **Configured & Funded** (`1–10 XLM`, `999 XLM` pool after smoke test) | `CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC` — [Stellar Expert ↗](https://stellar.expert/explorer/testnet/contract/CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC) |
| **USDC (Testnet SAC)** | **Configured, Pool Unfunded** (`1–10 USDC`, `0 USDC` pool) | `CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA` — [Stellar Expert ↗](https://stellar.expert/explorer/testnet/contract/CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA) |
| **Archived Sponsor-Quest Contract (`questar`)** | Archived | `CDDSGRKHZQAZPYJIETYOET3IDW5TYP6FKZRLAAVCBUHVRGKOXP6BHKQ2` (see [`docs/DEPLOYMENTS.md`](docs/DEPLOYMENTS.md) and [`docs/TX-TRAIL.md`](docs/TX-TRAIL.md); not reused for staking) |

### Key Testnet Transactions (`questar-staking`)

- **Deploy + `__constructor`:** [`ded7cfbb...`](https://stellar.expert/explorer/testnet/tx/ded7cfbb51a7b94a9f8d9051fbe371f3968fb5c601d458de8ab8814eb3294a6d)
- **Fund XLM Pool (1,000 XLM):** [`6ec06468...`](https://stellar.expert/explorer/testnet/tx/6ec06468e310aa0fbe0915d9599d0af0fd93862624e7a6d7a3b2840f12bd3f4f)
- **Smoke Test `stake` (2 XLM, Round #1):** [`df04fd34...`](https://stellar.expert/explorer/testnet/tx/df04fd34bf7cc5d4d8b65585b1203ca5f1f96d8ab07883f613eaa99802c1bba7)
- **Smoke Test `resolve` (score 8 -> 1.5x / 3 XLM):** [`3ebfb1d8...`](https://stellar.expert/explorer/testnet/tx/3ebfb1d839cf0e81fc3af92e382b320d298828a318806e10c560f139aabbaa5a)
- **Smoke Test `withdraw` (3 XLM):** [`4395a189...`](https://stellar.expert/explorer/testnet/tx/4395a1896b2ada357af8ac7aeb75f407ceaccb9b0f2add5dd8013f28257be1e3)

---

## Prior Work

- **Quiza:** Questar reuses the game design and architecture of Quiza, an earlier project of mine. The code in this repository was written during the hackathon window.
- **Built during the hackathon window (Dec 14–29, 2026):**
  - **Dec 15–16, 2026:** Initial sponsor-funded commit-reveal trivia prototype (Soroban contract, TypeScript bindings, Express + libSQL verifier, React 19 frontend, and Testnet E2E trail), now preserved intact in [`archive/`](archive/).
  - **Dec 16, 2026 (Phase 1):** Archived the earlier prototype with repaired workspace/script paths and added MIT [`LICENSE`](LICENSE), [`.env.example`](.env.example), root [`package.json`](package.json), [`scripts/dev-runner.js`](scripts/dev-runner.js), and [`README.md`](README.md).
  - **Dec 16, 2026 (Phase 2):** Implemented the fresh Soroban staking contract (`contracts/questar/`) with `__constructor`, per-token stake limits, one open round per player per token, full `2.0x` reserve locking, donation-safe invariant (`balance >= pool + locked + owed`), token-disable safety, TTL extensions, and 18 Cargo tests.
  - **Dec 16, 2026 (Phase 3):** Deployed `questar-staking` (`CB5BHIW2G27PP3XW6OHNT3B7IX6DCCVCQOPPKYNT7DNHLPZ5FPNDQDJA`) on Stellar Testnet with separate `questar-admin` and `questar-verifier` identities, configured XLM (`1–10 XLM`, `1,000 XLM` pool) and Testnet USDC (`1–10 USDC`, pool unfunded), and completed an on-chain `stake -> resolve -> withdraw` smoke test.

---

## License

This project is licensed under the [MIT License](LICENSE).
