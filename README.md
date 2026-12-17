# Questar — Stake. Play. Win.

> **Non-custodial XLM skill-gaming trivia on [Stellar](https://stellar.org)** (built during the Dec 14–29, 2026 hackathon window). The Soroban staking contract is live on Stellar Testnet and the Fastify 5 backend API (`apps/api/`) is implemented and tested; the Vite + React 19 + TypeScript web UI (`src/`) is **planned** for Phase 5.

> **Security & Testnet Notice:** Questar targets the **Stellar Testnet** only for testing, evaluation, and demonstration purposes. All smart contracts (current and archived) are **unaudited** — do not use real mainnet funds. No private keys or secrets (`S...`) are ever stored or committed to this repository.

---

## What Questar Does & Who It Is For

- **What it does:** Questar is a non-custodial XLM trivia platform on Stellar Testnet.
  - **Built today (Phases 1–4):**
    - A deployed Soroban staking smart contract ([`contracts/questar/`](contracts/questar/)) backed by an XLM house liquidity pool (`1–10 XLM` stakes). It enforces upfront `2.0x` reserve locking, one open round per wallet, verifier-only `commit_round(round_id, hash)` before `resolve(round_id, score)`, progressive payouts (`1.2x` to `2.0x`) via `withdraw`, and 100% stake recovery via `claim_timeout` after 7,200 seconds.
    - A Fastify 5 + TypeScript backend API ([`apps/api/`](apps/api/)) with dual PGlite (local) / PostgreSQL (production) storage, Freighter SEP-53 single-use challenge auth + 15-minute HMAC sessions, an original 40-question committed sample bank (real bank kept out of Git), on-chain round verification, commit-before-serve question delivery, single scoring, post-resolve-only reveal, Daily Challenge, Practice Mode, and a crash/timeout-safe settlement retry sweeper.
  - **Planned (Phase 5 — not built yet):** The Vite + React 19 + TypeScript web frontend (`src/` — `Home`, `Quiz`, `Results`, `Profile`, `Leaderboard`, `StakeModal`, `ShareModal`, `Navbar`, and `src/lib/questarContract.ts`).
- **Who it is for:**
  - **Players on Stellar Testnet** *(once Phase 5 ships)* who want fast, skill-based XLM trivia with verifiable commit-reveal scoring and non-custodial timeout protection.
  - **Hackathon judges & Stellar/Soroban developers** *(today)* evaluating the live Soroban staking contract, upfront `2.0x` reserve solvency accounting, `commit_round` / post-resolve reveal protocol, and crash-safe backend verifier.

---

## Pre-existing Work

*This section is audited against [`jotel-dev/Quiza`](https://github.com/jotel-dev/Quiza) (last commit `b4d6208`, Oct 10, 2026) and this repository's git history (starting Dec 15, 2026), and is updated after every phase.*

### Earlier Project: Quiza
- **Quiza** ([https://github.com/jotel-dev/Quiza](https://github.com/jotel-dev/Quiza)) is an earlier open-source project of mine (last updated Oct 10, 2026, before the Dec 14–29, 2026 hackathon window).

### What Questar Reuses (Design & File-by-File Audit)
An automated hash and line-level audit across every tracked file in this repository (including [`archive/`](archive/) and [`apps/api/`](apps/api/)) against `Quiza` found **zero exact copied code files**, **zero reused trivia questions** (`0/40` exact matches in `apps/api/data/questions.sample.json`, `0/10` in `archive/verifier/data/demo-quest.seed.json`, and `0` in `archive/web/src/data/sampleQuests.ts` vs. Quiza's 100 questions), and **zero reused visual/audio assets**. The reused concepts and file-level adaptations are:

| File(s) in Questar | What Is Reused / Adapted from Quiza |
| :--- | :--- |
| **Product & Architecture Design** | Game loop (*Stake. Play. Win.*), 4 trivia categories (Mathematics, Geography, History, General Knowledge), payout tiers (`10 = 2.0x`, `8–9 = 1.5x`, `7 = 1.2x`, `0–6 = 0.0x`), 3 modes (Stake & Win, Daily Challenge, Practice), 7,200-second timeout window, Fastify + PGlite/PostgreSQL backend stack, and SEP-53 challenge + 15-minute HMAC session flow. |
| [`contracts/questar/src/`](contracts/questar/src/) (`lib.rs`, `storage.rs`, `types.rs`, `errors.rs`, `events.rs`, `test.rs`) | Written fresh from scratch on `soroban-sdk 30.0.0` (split across 6 modules vs. Quiza's single-file `contracts/quiza/src/lib.rs` on `soroban-sdk 26.1.1`). Reuses the core staking entrypoint model (`__constructor`, `stake`, `resolve`, `withdraw`, `claim_timeout`, `fund_pool`, `withdraw_pool`, `set_verifier`) and `pool`/`locked`/`owed` accounting concepts. |
| [`apps/api/`](apps/api/) (`src/*.ts`, `test/*.ts`, `data/questions.sample.json`) | Written fresh from scratch in TypeScript on Fastify 5 + PGlite/PostgreSQL + `@stellar/stellar-sdk 17.4.0`. Reuses the high-level REST endpoint concepts (`/api/challenge`, `/api/session`, `/api/round-questions`, `/api/verify-round`, `/api/daily-challenge`, `/api/leaderboard`, `/api/profile/:address`) and SEP-53 + 15-minute HMAC session design; zero code or trivia questions copied from Quiza. |
| [`scripts/dev-runner.js`](scripts/dev-runner.js) | Written fresh in ESM; reuses the concept of running `apps/api` (port `3001`) and root Vite (port `5173`) concurrently with prefixed logs and Windows `taskkill` cleanup (like `Quiza/scripts/dev-runner.js`). |
| [`README.md`](README.md) | Reuses the payout table, API endpoint overview, and general section structure; rewritten fresh for Questar. |
| [`LICENSE`](LICENSE) | Standard MIT License text with `Copyright (c) 2026 jotel-dev` (same license text as `Quiza/LICENSE`). |
| [`.env.example`](.env.example), [`Cargo.toml`](Cargo.toml), [`render.yaml`](render.yaml) | Standard Stellar Testnet RPC/passphrase/XLM SAC identifiers and standard Soroban release-profile Cargo flags (`opt-level = "z"`, `lto = true`, `panic = "abort"`). |
| [`archive/`](archive/) | **Not from Quiza.** Built fresh on Dec 15–16, 2026 (during this hackathon window) as an earlier sponsor-funded commit-reveal quest prototype (`create_quest`/`submit_result`/`claim`/`reveal`/`reclaim`, Express 5 + libSQL/Turso) before pivoting to staking. Shares only standard Stellar SEP-53 message hashing (`sha256("Stellar Signed Message:\n" || message)`) in `archive/verifier/src/auth.ts`. |

### What Was Built During the Hackathon Window (Dec 14–29, 2026) & How It Differs from Quiza

- **Timeline (verified from `git log`):**
  - **Dec 15–16, 2026:** Built an initial sponsor-funded commit-reveal trivia prototype (Soroban contract, TypeScript bindings, Express 5 + libSQL/Turso verifier, React 19 UI, and Testnet E2E trail), now preserved intact in [`archive/`](archive/).
  - **Dec 16, 2026 (Phase 1):** Archived the earlier prototype with repaired workspace/script paths and created [`LICENSE`](LICENSE), [`.env.example`](.env.example), [`package.json`](package.json), [`scripts/dev-runner.js`](scripts/dev-runner.js), and [`README.md`](README.md).
  - **Dec 16, 2026 (Phase 2):** Implemented the fresh Soroban staking contract in [`contracts/questar/`](contracts/questar/) with 25 Cargo tests and zero Clippy warnings.
  - **Dec 16, 2026 (Phase 3):** Deployed the fresh XLM-only `questar-staking` contract (`CAPO6ZZKK3AKTUBQ7K7CCA64CWYCDWAJHUDSPRXWJ5LTGMQEQ5ADZXUF`) on Stellar Testnet with separate `questar-admin` and `questar-verifier` identities, configured XLM (`1–10 XLM`), funded `1,000 XLM`, and ran an on-chain `stake -> commit_round -> resolve -> withdraw` smoke test.
  - **Dec 16–17, 2026 (Phase 4):** Implemented the Fastify 5 + TypeScript backend API in [`apps/api/`](apps/api/) with PGlite/PostgreSQL storage, SEP-53 + 15-minute HMAC auth, 40 brand-new sample questions (private bank gitignored), commit-before-serve on-chain verification, post-resolve-only reveal, Daily Challenge, Practice Mode, crash/timeout-safe settlement retry sweeper, and 9 Vitest integration/security tests.
- **Concrete Technical Differences from Quiza:**
  1. **On-chain round commitment (`commit_round`) & commit-before-serve:** Questar adds verifier-only `commit_round(round_id, hash)` + `get_commitment` + `RoundCommitted` on-chain and rejects `resolve` on uncommitted rounds (`RoundNotCommitted`). `apps/api` commits the v1 canonical JSON SHA-256 hash and waits for on-chain confirmation before serving questions, and reveals `(questions, answers, salt, canonicalJson)` **only** after on-chain `resolve` is confirmed (`GET /api/rounds/:roundId/reveal`). Quiza had no on-chain question/answer commitment or post-resolve reveal.
  2. **Upfront `2.0x` reserve locking:** Questar moves `1.0x` from `pool` + `1.0x` player stake into `locked` (`2.0x`) on `stake`, preventing concurrent open rounds from oversubscribing the pool, and releases unused reserves on `resolve` or `claim_timeout`. Quiza locked only `1.0x` on `stake` and checked pool liquidity only at `resolve`.
  3. **One open round per `(player, token)`:** Questar enforces `DataKey::ActiveRound(player, token)` (cleared on `resolve` and `claim_timeout`). Quiza allowed unlimited open rounds per wallet.
  4. **Per-token stake limits & overflow-safe payout math:** Questar stores `[min_stake, max_stake]` per token (rejecting `max_stake > i128::MAX / 2`), derives `won` on-chain from `score` (`resolve(round_id, score)` instead of `(round_id, won, score)`), and computes `1.5x`/`1.2x` as `stake + stake / 2` and `stake + stake / 5` to eliminate intermediate `stake * 15` overflow.
  5. **Donation-safe solvency invariant & fee-on-transfer guard:** Questar enforces `token.balance(contract) >= pool + locked + owed` on every token-mutating entrypoint and verifies exact received transfer deltas. Quiza did not check live token balances or transfer deltas on-chain.
  6. **Strict timeout boundary, submission deadline sweeper & crash recovery:** Questar rejects `commit_round` and `resolve` at or after `7,200s` (`RoundExpired`) and transfers the 100% stake refund directly in `claim_timeout`. `apps/api` sets a submission deadline well inside 7,200s once questions are served, sweeps unsubmitted served rounds as `score = 0` (leaving unserved rounds untouched for `claim_timeout`), and reconciles on-chain `get_commitment` / `get_round` state before retrying after process restarts or timed-out transactions.
  7. **XLM-only scope, private question bank separation & Soroban SDK 30.0.0:** Questar is XLM-only on `soroban-sdk 30.0.0` (120-day persistent TTLs) and commits only a small 40-question sample bank while keeping production trivia answers out of Git via `QUESTIONS_PATH` / gitignored `apps/api/data/questions.json`.

### Third-Party Libraries & Generated Code
- **Active project:**
  - Rust / Soroban ([`Cargo.toml`](Cargo.toml), [`contracts/questar/Cargo.toml`](contracts/questar/Cargo.toml)): `soroban-sdk 30.0.0` (plus transitive Rust crates locked in [`Cargo.lock`](Cargo.lock)).
  - Fastify API ([`apps/api/package.json`](apps/api/package.json)): `fastify 5`, `@fastify/cors`, `@fastify/rate-limit`, `@electric-sql/pglite`, `pg`, `@stellar/stellar-sdk 17.4.0`, `dotenv`, `typescript`, `tsx`, `vitest`.
  - Node.js standard library only in [`scripts/dev-runner.js`](scripts/dev-runner.js).
- **Archived prototype ([`archive/`](archive/)):**
  - **Generated code:** [`archive/packages/questar-bindings/`](archive/packages/questar-bindings/) — TypeScript bindings generated by `stellar contract bindings typescript` (`stellar-cli 30.0.1`).
  - **Third-party libraries:** `soroban-sdk 30.0.0` (`archive/contracts/questar`); `express 5`, `@libsql/client`, `@stellar/stellar-sdk 17.4.0`, `cors`, `dotenv`, `typescript`, `eslint` (`archive/verifier`); `react 19`, `react-dom 19`, `vite 6`, `vitest 3`, `@creit.tech/stellar-wallets-kit`, `@stellar/stellar-sdk 17.4.0`, `buffer`, `typescript`, `eslint` (`archive/web`).

---

## Current Status: What Exists, What Is Unfinished, and What Is Mocked

| Area | Status | Notes |
| :--- | :--- | :--- |
| **Soroban Staking Contract (`contracts/questar/`)** | **Implemented & Live on Testnet** | Deployed at `CAPO6ZZKK3AKTUBQ7K7CCA64CWYCDWAJHUDSPRXWJ5LTGMQEQ5ADZXUF`, funded with `1,000 XLM` (`999 XLM` after smoke test), 25 Cargo tests passing, Clippy clean. |
| **Fastify 5 Backend API (`apps/api/`)** | **Implemented & Tested (Phase 4)** | PGlite locally / PostgreSQL via `DATABASE_URL`, SEP-53 auth + 15-min HMAC sessions, XLM-only on-chain verification, commit-before-serve, single scoring, post-resolve-only reveal, Daily Challenge, Practice Mode, crash/timeout-safe retry sweeper. 9 Vitest tests passing; live Testnet `SorobanChainClient` reads verified. |
| **TypeScript Frontend (`src/`)** | **Unfinished (Planned — Phase 5)** | Not yet built. Will implement Vite + React 19 + TypeScript UI (`Home`, `Quiz`, `Results`, `Profile`, `Leaderboard`, `StakeModal`, `ShareModal`, `Navbar`) and `src/lib/questarContract.ts`. |
| **Local Dev Runner (`scripts/dev-runner.js`)** | **Implemented (API Active; Web Planned)** | Starts `apps/api` on `http://localhost:3001` (`GET /health`) today and skips root Vite (`:5173`) until Phase 5. |
| **Mocked / Sample / Test-Only Components** | **Test-only / Sample** | `apps/api/data/questions.sample.json` is a small 40-question sample bank committed for local dev and automated tests (keep the production bank out of Git via `QUESTIONS_PATH` or gitignored `apps/api/data/questions.json`). `apps/api/test/helpers.ts` uses an in-memory `ChainClient` + `TestClock` to test RPC timeouts, restarts, and sweeping deterministically (live Testnet reads are verified separately via `SorobanChainClient`). `contracts/questar/src/test.rs` uses Soroban `testutils` and a local `FeeToken` stub. Inside `archive/`, `MockQuestarClient` and `DRY_RUN=true` mock on-chain calls for unit/local tests. |

---

## Architectural Highlights

- **Soroban Staking Contract (Implemented — `contracts/questar/`):**
  - Atomic `__constructor(admin, verifier)` prevents initialization front-running.
  - **On-chain round commitment (`commit_round(round_id, hash)`):** Verifier-only, once per round, only while open and before the 7,200-second timeout. `resolve(round_id, score)` rejects any round without an on-chain commitment (`RoundNotCommitted`).
  - Admin-configured per-token `[min_stake, max_stake]` bounds plus a limit of one open round per `(player, token)` (cleared on `resolve` and `claim_timeout`) cap how much a single wallet can reserve at once; note that an attacker using many wallets can still reserve the pool.
  - Disabling a token via `set_token_allowed(token, false)` blocks **new stakes only**; `commit_round`, `resolve`, `withdraw`, `claim_timeout`, and `withdraw_pool` remain operational.
  - Each open round reserves its full `2.0x` maximum payout in `locked` (`stake` + `1.0x` house reserve from `pool`) and releases any unused reserve back to `pool` on `resolve(round_id, score)` or `claim_timeout(round_id)`.
  - Mutually exclusive terminal states (`Open -> Resolved | TimedOut`), strict rejection of `commit_round` and `resolve` at or after the 7,200-second timeout, and 100% stake refund via `claim_timeout` at or after 7,200 seconds.
  - Donation-safe per-token solvency invariant enforced on every token-mutating entrypoint:
    $$\text{Contract Balance} \ge \text{pool} + \text{locked} + \text{owed}$$
  - Automatic TTL extensions for instance storage, rounds, round commitments, active-round locks, token accounting, and `PlayerOwed` entries.
- **Fastify 5 Backend Verifier & Sweeper (Implemented — `apps/api/`):**
  - **Non-Custodial SEP-53 Auth:** `GET /api/challenge` issues single-use nonces (5-min TTL, atomically consumed); `POST /api/session` verifies Ed25519 SEP-53 signatures and issues 15-minute HMAC-SHA256 Bearer tokens. Player secret keys are never requested or stored.
  - **On-Chain Verification & Commit-Before-Serve:** `POST /api/round-questions` verifies on-chain (`get_round`) that the round is `Open`, owned by the signed-in player, denominated in native XLM, and safely inside the 7,200s timeout window. It generates `(questions, answers, random 32-byte salt)`, submits `commit_round(round_id, hash)`, **waits for on-chain confirmation**, and only then serves the 10 questions (answers & salt stripped). Repeat requests for the same round return the exact same questions without duplicating `commit_round`.
  - **Single Scoring & Post-Resolve Reveal:** `POST /api/verify-round` scores each round atomically at most once and queues on-chain `resolve(round_id, score)`. Questions, answers, salt, and `canonicalJson` are revealed **only after `resolve` is confirmed on-chain** (`POST /api/verify-round`, `GET /api/round-status/:roundId`, and `GET /api/rounds/:roundId/reveal`).
  - **Submission Deadline, Sweeper & Crash/Timeout Safety:** Once questions are served, `apps/api` sets a submission deadline (default `300s`, strictly bounded inside `7,200s - 600s`). Unsubmitted served rounds are swept to `score = 0` and retried until confirmed, while unserved rounds are left untouched so players retain their 7,200-second `claim_timeout` refund. Both `commit_round` and `resolve` retries inspect on-chain state (`get_commitment` / `get_round`) first and recover cleanly after process restarts or timed-out RPC calls without sending duplicate transactions.

---

## Commitment Hash Format (v1)

The 32-byte commitment hash stored by `commit_round(round_id, hash)` is computed as:

```text
hash = SHA-256(UTF-8(canonical_json))
```

where `canonical_json` is a compact UTF-8 JSON string (no extra whitespace, exact key order):

```json
{"v":1,"round_id":"<decimal u64>","questions":[{"id":"<string>","prompt":"<string>","options":["<A>","<B>","<C>","<D>"]}],"answers":[0,2,1,3,0,1,2,0,3,1],"salt":"<64 lowercase hex chars (32 random bytes)>"}
```

- `v`: version integer (`1`).
- `round_id`: base-10 string representation of the on-chain `u64` round ID.
- `questions`: ordered array of the 10 round questions (`id`, `prompt`, `options` in that exact key order).
- `answers`: ordered array of 0-based correct option indices (`0..=3`) corresponding to `questions`.
- `salt`: 32 cryptographically random bytes encoded as 64 lowercase hex characters, revealed only after `resolve` is confirmed on-chain.

---

## Game Modes & Payouts *(Contract & API Built; Web UI Planned — Phase 5)*

| Game Mode | Mechanics | Status |
| :--- | :--- | :--- |
| **Stake & Win** | Stake **XLM** (`1–10 XLM`), pick a category (Mathematics, Geography, History, General Knowledge), and answer 10 timed questions. | Contract live (Phases 2–3); API implemented (Phase 4); Web UI **planned** (Phase 5) |
| **Daily Challenge** | Synchronized set of 10 daily questions (deterministic by UTC date) competing on a global daily leaderboard. | API implemented (Phase 4); Web UI **planned** (Phase 5) |
| **Practice Mode** | Free-play mode with no wallet popups or on-chain transactions. | API implemented (Phase 4); Web UI **planned** (Phase 5) |

### Payout Multipliers *(Live On-Chain in `contracts/questar/` & Matched in `apps/api/`)*

| Final Score (out of 10) | Payout Multiplier | Outcome |
| :--- | :--- | :--- |
| **10 / 10** | **2.0x** | Double your stake |
| **8 – 9 / 10** | **1.5x** | +50% net profit |
| **7 / 10** | **1.2x** | +20% net profit |
| **0 – 6 / 10** | **0.0x** | Stake retained in house liquidity pool |

---

## System Architecture *(Contract Live, API Built; Web UI Planned for Phase 5)*

```mermaid
sequenceDiagram
    autonumber
    actor Player as Player (Freighter Wallet)
    participant UI as Vite Frontend (React 19 + TS, :5173 — Phase 5)
    participant API as Fastify API (:3001 — Phase 4)
    participant DB as Database (PGlite / PostgreSQL)
    participant Contract as QuestarContract (Soroban Testnet)

    Note over Player,UI: 1. Stake & Session Auth
    Player->>Contract: stake(player, XLM, amount) [Freighter]
    Contract-->>Player: RoundOpened (round_id, reserves 2.0x max_payout)
    Player->>API: GET /api/challenge?address=G...
    API-->>Player: Single-use nonce
    Player->>Player: Sign nonce via Freighter (SEP-53)
    Player->>API: POST /api/session (address, nonce, signature)
    API-->>Player: 15-min HMAC session token

    Note over Player,Contract: 2. On-Chain Commitment & Question Delivery
    Player->>API: POST /api/round-questions [Bearer token, round_id]
    API->>Contract: get_round(round_id) [verify Open, player, XLM, timeout window]
    API->>DB: Select 10 questions + random 32-byte salt, compute SHA-256 hash
    API->>Contract: commit_round(round_id, hash) [Verifier signer]
    Contract-->>API: RoundCommitted (confirmed on-chain)
    API->>DB: Record submission deadline (< 7,200s)
    API-->>Player: Deliver 10 trivia questions (answers & salt hidden)

    Note over Player,Contract: 3. Scoring, Settlement & Post-Resolve Reveal
    Player->>API: POST /api/verify-round [Bearer token, round_id, answers]
    API->>API: Score once against server-side answer keys
    API->>Contract: resolve(round_id, score) [Verifier signer, requires commitment]
    Contract->>Contract: Release unused reserve to pool, credit owed
    Contract-->>API: RoundResolved (confirmed on-chain)
    API-->>Player: Final score, payout, tx hash & reveal (questions, answers, salt)

    Note over Player,Contract: 4. Withdrawal or Timeout Recovery
    Player->>Contract: withdraw(player, XLM) [Freighter]
    Contract->>Player: Transfer owed XLM payout
    Note over Player,Contract: If unresolved at >= 7,200s: claim_timeout(round_id) refunds 100% of stake
```

---

## Repository Layout

Only files and directories that currently exist in this repository are listed below:

```text
questar/
├── apps/
│   └── api/                        # Fastify 5 + TypeScript backend API (Phase 4)
│       ├── data/
│       │   └── questions.sample.json  # Small 40-question original sample bank (real bank gitignored)
│       ├── src/
│       │   ├── app.ts              # Fastify routes (auth, round-questions, verify-round, reveal, daily, practice, leaderboard, profile)
│       │   ├── auth.ts             # SEP-53 signature verification, single-use challenges & 15-min HMAC sessions
│       │   ├── config.ts           # Environment & timeout window validation (XLM-only)
│       │   ├── db.ts               # Dual PGlite (local) / PostgreSQL (prod) adapter & schema
│       │   ├── index.ts            # Server entrypoint (port 3001)
│       │   ├── questions.ts        # Question bank loader, daily deterministic selector, v1 canonical hash & payout math
│       │   ├── settlement.ts       # Persistent settlement queue, retry sweeper & restart/timeout recovery
│       │   └── soroban.ts          # Soroban RPC client (`get_round`, `get_commitment`, `get_owed`, `commit_round`, `resolve`)
│       ├── test/
│       │   ├── api.test.ts         # 9 Vitest integration, security, sweeper & recovery tests
│       │   └── helpers.ts          # In-memory ChainClient with fault injection & TestClock
│       ├── package.json            # API dependencies & scripts
│       ├── tsconfig.json           # TypeScript strict config
│       └── vitest.config.ts        # Vitest runner config
├── archive/                        # Earlier sponsor-funded commit-reveal prototype (Dec 15–16, preserved intact)
│   ├── Cargo.toml                  # Standalone Cargo workspace for the archived contract
│   ├── contracts/questar/          # Archived Soroban sponsor-quest contract & 19 tests
│   ├── packages/questar-bindings/  # Generated TypeScript bindings for the archived contract
│   ├── verifier/                   # Archived Express 5 + libSQL/Turso verifier & 8 tests
│   └── web/                        # Archived Vite + React 19 + TS frontend & 4 Vitest tests
├── contracts/
│   └── questar/                    # Soroban staking contract (Rust, soroban-sdk 30.0.0)
│       ├── Cargo.toml              # Contract crate manifest
│       └── src/
│           ├── lib.rs              # __constructor, stake, commit_round, resolve, withdraw, claim_timeout
│           ├── storage.rs          # Instance/persistent DataKey & TTL extension helpers
│           ├── types.rs            # Round, RoundStatus, TokenConfig, TokenAccounting, ContractConfig
│           ├── errors.rs           # Typed Soroban contract errors
│           ├── events.rs           # Contract events (incl. RoundCommitted, VerifierUpdated)
│           └── test.rs             # 25 unit, commitment, auth, TTL, concurrency, and invariant tests
├── docs/                           # Deployment & transaction records
│   ├── STAKING-DEPLOYMENT.md       # Testnet deployment, hash format & smoke test for questar-staking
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

Planned directories to be added in the next phase:
- `src/` — Vite + React 19 + TypeScript frontend (`src/lib/questarContract.ts`, pages, components) (Phase 5)

---

## How to Run What Exists Today

Every command below runs on a **fresh clone** with no private keys, Docker, external database, or local Stellar CLI identities required.

### Prerequisites

- **Rust & Cargo** (`1.80+`) with the `wasm32v1-none` target (`rustup target add wasm32v1-none`)
- **Stellar CLI** (`30.x`) for building and querying the Soroban contract
- **Node.js** `>= 20.0.0` and **npm** `>= 10.0.0`

### 1. Clone & Copy Environment Template

```powershell
git clone https://github.com/jotel-dev/questar.git
cd questar
Copy-Item .env.example .env
```

### 2. Test, Lint & Build the Staking Smart Contract (`contracts/questar/`)

```powershell
# Run all 25 contract tests
cargo test

# Run Clippy with warnings denied
cargo clippy --all-targets -- -D warnings

# Build optimized Soroban WASM
stellar contract build
```

### 3. Inspect the Live Stellar Testnet Contract (Read-Only, No Keys Needed)

Read-only simulations (`--send=no`) accept any public Stellar account address as `--source-account` — no local CLI identity or secret key is needed:

```powershell
$pub = "GDTYOAJRCPQE6SHHXP4XIDDLOVHGNA3IJTGS7FJVOI44MPIYIYWGQOEX"
$contract = "CAPO6ZZKK3AKTUBQ7K7CCA64CWYCDWAJHUDSPRXWJ5LTGMQEQ5ADZXUF"
$xlmSac = "CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC"

# Check contract config (admin, verifier, timeout_seconds)
stellar contract invoke --id $contract --source-account $pub --network testnet --send=no -- get_config

# Check native XLM house pool accounting
stellar contract invoke --id $contract --source-account $pub --network testnet --send=no -- get_accounting --token $xlmSac

# Check Round #1 on-chain commitment hash
stellar contract invoke --id $contract --source-account $pub --network testnet --send=no -- get_commitment --round_id 1
```

### 4. Install, Test & Run the Fastify API (`apps/api/`)

`apps/api` automatically initializes an embedded **PGlite** database locally (no Docker or Postgres required) and falls back to `apps/api/data/questions.sample.json` if no private question bank is configured via `QUESTIONS_PATH` or `apps/api/data/questions.json`.

```powershell
# Install API dependencies
npm --prefix apps/api ci

# Run all 9 Vitest integration, security, sweeper & recovery tests
npm --prefix apps/api test

# Compile TypeScript
npm --prefix apps/api run build

# Start the local dev server on http://127.0.0.1:3001 (GET /health)
npm run dev
```

To sign live Testnet `commit_round` and `resolve` transactions from `apps/api`, set `VERIFIER_SECRET_KEY` and `SESSION_HMAC_SECRET` in your local `.env` (never commit `.env`), and point `QUESTIONS_PATH` to your private question bank outside Git.

### 5. Install & Run the Archived Prototype Tests (`archive/`)

```powershell
# Install and build archived TypeScript contract bindings
npm --prefix archive/packages/questar-bindings ci
npm --prefix archive/packages/questar-bindings run build

# Install archived verifier and web dependencies
npm --prefix archive/verifier ci
npm --prefix archive/web ci

# Run all archived test suites (19 contract + 8 verifier + 4 web tests)
cargo test --manifest-path archive/Cargo.toml
npm run archive:verifier:test
npm run archive:web:test
```

### 6. Planned Commands (Phase 5)

- `npm test` — Vitest frontend & timeout recovery tests (Phase 5)
- `npm run dev` will also launch the Vite frontend on `http://localhost:5173` once Phase 5 is built.

---

## Deployed Smart Contracts (Stellar Testnet)

> **Unaudited & Testnet Only:** Public contract IDs and explorer links only — no private keys or secrets are stored in this repository. Full deployment details, role addresses, hash format, and smoke-test transactions are recorded in [`docs/STAKING-DEPLOYMENT.md`](docs/STAKING-DEPLOYMENT.md).

| Component | Status | Contract ID / Explorer |
| :--- | :--- | :--- |
| **Questar Staking Contract (`questar-staking`)** | **Live (Testnet, XLM Only)** | `CAPO6ZZKK3AKTUBQ7K7CCA64CWYCDWAJHUDSPRXWJ5LTGMQEQ5ADZXUF` — [Stellar Expert ↗](https://stellar.expert/explorer/testnet/contract/CAPO6ZZKK3AKTUBQ7K7CCA64CWYCDWAJHUDSPRXWJ5LTGMQEQ5ADZXUF) |
| **Native XLM (Testnet SAC)** | **Configured & Funded** (`1–10 XLM`, `999 XLM` pool after smoke test) | `CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC` — [Stellar Expert ↗](https://stellar.expert/explorer/testnet/contract/CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC) |
| **Archived Sponsor-Quest Contract (`questar`)** | Archived | `CDDSGRKHZQAZPYJIETYOET3IDW5TYP6FKZRLAAVCBUHVRGKOXP6BHKQ2` (see [`docs/DEPLOYMENTS.md`](docs/DEPLOYMENTS.md) and [`docs/TX-TRAIL.md`](docs/TX-TRAIL.md); not reused for staking) |

### Key Testnet Transactions (`questar-staking`)

- **Deploy + `__constructor`:** [`adb33088...`](https://stellar.expert/explorer/testnet/tx/adb3308830076e7f438d700fe86317a8f3b3944ba503a92e2d918fc811fb60d7)
- **Configure XLM (`1–10 XLM`):** [`b242ebe5...`](https://stellar.expert/explorer/testnet/tx/b242ebe509e23128e3c1aef67bcbc4a5ce53113ce0527e50a3f4fe10ba7015f8)
- **Fund XLM Pool (`1,000 XLM`):** [`36b2bab3...`](https://stellar.expert/explorer/testnet/tx/36b2bab3029f4fc61f21d293b1fcea2f886b34266b47ba5579af8ece4a5d676b)
- **Smoke Test `stake` (`2 XLM`, Round #1):** [`f1ff6f46...`](https://stellar.expert/explorer/testnet/tx/f1ff6f4684c60b4d6733ddf926738d16b902c2a04dee3bace979157b02526575)
- **Smoke Test `commit_round` (Round #1 SHA-256 commitment):** [`7cef340e...`](https://stellar.expert/explorer/testnet/tx/7cef340e27a69fe7b65c550ce9db82ddf7d2f02ffeb0d028aca788a5c51b37b8)
- **Smoke Test `resolve` (score 8 -> `1.5x` / `3 XLM`):** [`9b24ecbf...`](https://stellar.expert/explorer/testnet/tx/9b24ecbfdd501c764c3ae600b5c97183d937aa70238c018ed82a3176819d48e0)
- **Smoke Test `withdraw` (`3 XLM`):** [`b85e5bb1...`](https://stellar.expert/explorer/testnet/tx/b85e5bb196cd67f0befa14a191c6b19138ab63118e40b8545d30e19d04ffb55c)

---

## License

This project is licensed under the [MIT License](LICENSE).
