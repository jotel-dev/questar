# Questar — Stake. Play. Win.

> **Non-custodial Web3 skill-gaming trivia on [Stellar](https://stellar.org)** (in active development for the Dec 14–29, 2026 hackathon window). Players will stake XLM or USDC, answer 10 timed trivia questions, and claim progressive payouts directly from a **Soroban smart contract**.

> **Status (Phase 1 — Repo Setup):** This repository is currently transitioning to the **Stake. Play. Win.** architecture. The earlier working **sponsor-funded commit-reveal quest** prototype (built Dec 15–16, 2026) has been preserved without deletion under [`archive/`](archive/). New staking contract, Fastify API, and TypeScript frontend components are marked **Planned** below until implemented in upcoming phases.

---

> **Security & Testnet Notice:** Questar targets the **Stellar Testnet** only for testing, evaluation, and demonstration purposes. All smart contracts (archived and planned) are **unaudited** — do not use real mainnet funds. No private keys or secrets (`S...`) are ever stored or committed to this repository.

---

## Overview

**Questar** is a non-custodial decentralized trivia platform on Stellar. Players will stake **XLM** or **USDC**, choose from four categories (**Mathematics**, **Geography**, **History**, **General Knowledge**), and answer 10 timed questions to earn progressive payouts funded by an on-chain house liquidity pool.

### Highlights (Current & Planned)

- **Repository & Tooling (Implemented):** MIT [`LICENSE`](LICENSE), environment template [`.env.example`](.env.example), unified local dev orchestrator [`scripts/dev-runner.js`](scripts/dev-runner.js) (API on port `3001`, frontend on port `5173`), and preserved earlier sponsor-quest prototype in [`archive/`](archive/).
- **Non-Custodial Auth & Session Signing (Planned — Phase 4 & 5):** Freighter SEP-53 message signing with single-use nonces and 15-minute HMAC session tokens. Player secret keys (`S...`) are never requested or stored.
- **Soroban Staking Contract (Planned — Phase 2):** Fresh Rust smart contract in `contracts/questar/` implementing `stake`, verifier-only `resolve`, `withdraw`, and `claim_timeout` (100% stake reclaim after 7,200 seconds if unresolved), reserving each open round's full `2.0x` maximum payout from the house pool (releasing unused reserves on resolve or timeout), rejecting `resolve` after the 7,200-second timeout, and enforcing the donation-safe per-token accounting invariant:
  $$\text{Contract Balance} \ge \text{pool} + \text{locked} + \text{owed}$$
  so direct unsolicited token transfers cannot break accounting and concurrent open rounds can never oversubscribe the house pool.
- **Dual Database Backend (Planned — Phase 4):** Fastify 5 + TypeScript API in `apps/api/` using embedded **PGlite** locally and PostgreSQL via `DATABASE_URL` in production, with a settlement worker queue and retry sweeper.
- **Anti-Cheat Off-Chain Scoring (Planned — Phase 4):** Answer keys stay exclusively on the server; questions are bound to the player's on-chain `round_id`, and each round can be scored at most once.
- **TypeScript Frontend (Planned — Phase 5):** Vite + React 19 + TypeScript application under `src/` with `src/lib/questarContract.ts` for Soroban RPC, Freighter signing, and timeout recovery.

---

## Game Modes & Payouts *(Planned)*

| Game Mode | Mechanics | Status |
| :--- | :--- | :--- |
| **Stake & Win** | Pick XLM or USDC, category (Mathematics, Geography, History, General Knowledge), and stake amount; answer 10 timed questions. | Planned (Phase 2–5) |
| **Daily Challenge** | Synchronized set of 10 daily questions competing on a global leaderboard. | Planned (Phase 4–5) |
| **Practice Mode** | Free-play mode with no wallet popups or on-chain transactions. | Planned (Phase 5) |

### Payout Multipliers *(Planned)*

| Final Score (out of 10) | Payout Multiplier | Outcome |
| :--- | :--- | :--- |
| **10 / 10** | **2.0x** | Double your stake |
| **8 – 9 / 10** | **1.5x** | +50% net profit |
| **7 / 10** | **1.2x** | +20% net profit |
| **0 – 6 / 10** | **0.0x** | Stake retained in house liquidity pool |

---

## System Architecture *(Planned)*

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
    Contract-->>Player: RoundOpened (round_id)
    Player->>API: GET /api/challenge?address=G...
    API-->>Player: Single-use nonce
    Player->>Player: Sign nonce via Freighter (SEP-53)
    Player->>API: POST /api/session (address, nonce, signature)
    API-->>Player: 15-min HMAC session token

    Note over Player,API: 2. Off-Chain Gameplay & Scoring
    Player->>API: POST /api/round-questions [Bearer token, round_id]
    API->>DB: Bind & fetch 10 questions (answers hidden)
    API-->>Player: 10 trivia questions
    Player->>API: POST /api/verify-round [Bearer token, round_id, answers]
    API->>API: Score once against server-side answer keys

    Note over API,Contract: 3. Settlement Queue & Payout
    API->>Contract: resolve(round_id, won, score) [Verifier signer]
    Contract->>Contract: Update pool / locked / owed invariant
    Contract-->>API: RoundResolved
    API-->>Player: Final score, payout status & tx link

    Note over Player,Contract: 4. Withdrawal or Timeout Recovery
    Player->>Contract: withdraw(player, token) [Freighter]
    Contract->>Player: Transfer owed payout
    Note over Player,Contract: If unresolved after 7,200s: claim_timeout(round_id) refunds 100% of stake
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
├── docs/                           # Deployment & transaction records from the archived prototype
│   ├── DEPLOY.md                   # Render + Vercel + Turso deployment guide (archived build)
│   ├── DEPLOYMENTS.md              # Testnet deployment record for the archived sponsor-quest contract
│   └── TX-TRAIL.md                 # On-chain Testnet transaction trail for the archived prototype
├── scripts/
│   ├── dev-runner.js               # Concurrent dev runner for apps/api (:3001) and frontend (:5173)
│   ├── e2e-testnet.ps1             # Stellar CLI E2E script for the archived sponsor-quest contract
│   └── seed-demo-quest.ps1         # Demo quest seeder for the archived sponsor-quest contract
├── Cargo.toml                      # Root Cargo workspace (excludes archive/; ready for Phase 2 contract)
├── LICENSE                         # MIT License
├── README.md                       # Project documentation (updated after each phase)
├── package.json                    # Root npm scripts
├── render.yaml                     # Render blueprint (currently points to archive/verifier)
└── .env.example                    # Environment variable template (no secrets)
```

Planned directories to be added in upcoming phases:
- `contracts/questar/` — New Soroban staking contract (Phase 2)
- `apps/api/` — Fastify 5 + TypeScript API with PGlite/PostgreSQL, settlement queue, and retry sweeper (Phase 4)
- `src/` — Vite + React 19 + TypeScript frontend (`src/lib/questarContract.ts`, pages, components) (Phase 5)

---

## Quick Start

### Prerequisites

- **Node.js** `>= 20.0.0` and **npm** `>= 10.0.0`
- **Freighter Wallet** browser extension (Stellar Testnet)
- **Rust & Cargo** + **Stellar CLI** (for building, testing, and deploying the Soroban contract)

### Current Setup (Phase 1)

1. Copy the environment template:
   ```powershell
   Copy-Item .env.example .env
   ```
2. Run the dev runner check:
   ```powershell
   npm run dev
   ```
   *(In Phase 1, `scripts/dev-runner.js` reports that `apps/api` and the root Vite frontend are scheduled for Phases 4 and 5. Once those phases are complete, `npm run dev` starts the API on `http://localhost:3001` and the frontend on `http://localhost:5173`.)*

---

## Testing

### Currently Runnable (Archived Prototype in `archive/`)

```powershell
# Archived Soroban contract unit & property tests (Cargo)
cd archive ; cargo test ; cd ..

# Archived verifier tests
npm run archive:verifier:test

# Archived frontend tests (Vitest)
npm run archive:web:test
```

### Planned Test Commands (Phases 2, 4, and 5)

- `cd contracts/questar ; cargo test` and `cargo clippy -- -D warnings` (Phase 2)
- `npm --prefix apps/api test` (Vitest API integration & security tests — Phase 4)
- `npm test` (Vitest frontend & timeout recovery tests — Phase 5)

---

## Deployed Smart Contracts (Stellar Testnet)

> **Unaudited & Testnet Only:** Public contract IDs only — no private keys or secrets are stored in this repository.

| Component | Status | Contract ID / Details |
| :--- | :--- | :--- |
| **Questar Staking Contract** | **Planned (Phase 3)** | Not yet deployed. A brand-new Testnet contract will be deployed once Phase 2 is complete. |
| **Native XLM (Testnet SAC)** | Reference | `CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC` |
| **USDC (Testnet SAC)** | Reference | `CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA` |
| **Archived Sponsor-Quest Contract** | Archived | `CDDSGRKHZQAZPYJIETYOET3IDW5TYP6FKZRLAAVCBUHVRGKOXP6BHKQ2` (see [`docs/DEPLOYMENTS.md`](docs/DEPLOYMENTS.md) and [`docs/TX-TRAIL.md`](docs/TX-TRAIL.md); will **not** be reused for the staking app) |

---

## Prior Work

- **Quiza:** Questar's target staking architecture (non-custodial Freighter SEP-53 sessions, per-token `pool + locked + owed` accounting invariant, 7,200-second timeout refund, Fastify + PGlite/PostgreSQL backend, and Vite + React 19 UI) is based on my earlier project **Quiza**. All Questar code, contracts, and Testnet deployments are written and deployed fresh in this repository.
- **Built during the hackathon window (Dec 14–29, 2026):**
  - **Dec 15–16, 2026:** Initial sponsor-funded commit-reveal trivia prototype (Soroban contract, TypeScript bindings, Express + libSQL verifier, React 19 frontend, and Testnet E2E trail), now preserved intact in [`archive/`](archive/).
  - **Dec 16, 2026 (Phase 1):** Archived the earlier prototype with repaired workspace/script paths, added MIT [`LICENSE`](LICENSE), [`.env.example`](.env.example), root [`package.json`](package.json), [`scripts/dev-runner.js`](scripts/dev-runner.js), and this [`README.md`](README.md).

---

## License

This project is licensed under the [MIT License](LICENSE).
