# Questar — Stake. Play. Win.

> **Non-custodial XLM skill-gaming trivia on [Stellar](https://stellar.org)** (built during the Dec 14–29, 2026 hackathon window). The Soroban staking contract (`contracts/questar/`), Fastify 5 backend API (`apps/api/`), and Vite + React 19 + TypeScript web frontend (`src/`) are all built, tested, and verified end-to-end on Stellar Testnet.

> **Security & Testnet Notice:** Questar targets the **Stellar Testnet** only for testing, evaluation, and demonstration purposes. All smart contracts (current and archived) are **unaudited** — do not use real mainnet funds. No private keys or secrets (`S...`) are ever stored or committed to this repository.

![Questar Dashboard on Stellar Testnet](docs/assets/questar-dashboard.png)

---

## What Questar Does & Who It Is For

- **What it does:** Questar is a non-custodial XLM trivia platform on Stellar Testnet across three layers:
  - **Soroban Staking Contract ([`contracts/questar/`](contracts/questar/)):** Live on Stellar Testnet (`CAPO6ZZKK3AKTUBQ7K7CCA64CWYCDWAJHUDSPRXWJ5LTGMQEQ5ADZXUF`) backed by an XLM house liquidity pool (`1–10 XLM` stakes). Enforces upfront `2.0x` reserve locking, one open round per wallet, verifier-only `commit_round(round_id, hash)` before `resolve(round_id, score)`, progressive payouts (`1.2x` to `2.0x`) via `withdraw`, and 100% stake recovery via `claim_timeout` after 7,200 seconds.
  - **Fastify 5 + TypeScript Backend API ([`apps/api/`](apps/api/)):** Dual PGlite (local) / PostgreSQL (production) storage, SEP-53 single-use challenge auth + 15-minute HMAC sessions, private question bank loading via `QUESTIONS_PATH` or `QUESTIONS_JSON_BASE64` (refusing to start in `NODE_ENV=production` with only the sample bank), on-chain round verification, commit-before-serve question delivery, single scoring, post-resolve-only reveal, Daily Challenge, Practice Mode, and a crash/timeout-safe settlement retry sweeper.
  - **Vite + React 19 + TypeScript Web App ([`src/`](src/)):** Mobile-friendly XLM-only UI using **Stellar Wallets Kit** (including **Varial**, formerly Freighter), supporting Stake & Win, Practice Mode, Daily Challenge, Leaderboard, Player Profile, one-click `withdraw` and 7,200-second `claim_timeout` recovery, and **in-browser Web Crypto SHA-256 commitment verification** on the Results page against live on-chain `get_commitment(round_id)`.
- **Who it is for:**
  - **Players on Stellar Testnet** who want fast, skill-based XLM trivia with verifiable commit-reveal scoring and non-custodial timeout protection.
  - **Hackathon judges & Stellar/Soroban developers** evaluating the full-stack Soroban staking contract, upfront `2.0x` reserve solvency accounting, `commit_round` / post-resolve reveal verification, and crash-safe verifier architecture.

---

## Pre-existing Work

*This section is audited against [`jotel-dev/Quiza`](https://github.com/jotel-dev/Quiza) (last commit `b4d6208`, Oct 10, 2026) and this repository's git history (starting Dec 15, 2026), and is updated after every phase.*

### Earlier Project: Quiza
- **Quiza** ([https://github.com/jotel-dev/Quiza](https://github.com/jotel-dev/Quiza)) is an earlier open-source project of mine (last updated Oct 10, 2026, before the Dec 14–29, 2026 hackathon window).

### What Questar Reuses (Design & File-by-File Audit)
An automated hash and line-level audit across every tracked file in this repository (including [`archive/`](archive/), [`apps/api/`](apps/api/), and [`src/`](src/)) against `Quiza` found **zero exact copied code files**, **zero reused trivia questions** (`0/40` exact matches in `apps/api/data/questions.sample.json`, `0/100` in the gitignored private bank `apps/api/data/questions.json`, `0/10` in `archive/verifier/data/demo-quest.seed.json`, and `0` in `archive/web/src/data/sampleQuests.ts` vs. Quiza's 100 questions), and **zero reused visual/audio assets**. The reused concepts and file-level adaptations are:

| File(s) in Questar | What Is Reused / Adapted from Quiza |
| :--- | :--- |
| **Product & Architecture Design** | Game loop (*Stake. Play. Win.*), 4 trivia categories (Mathematics, Geography, History, General Knowledge), payout tiers (`10 = 2.0x`, `8–9 = 1.5x`, `7 = 1.2x`, `0–6 = 0.0x`), 3 modes (Stake & Win, Daily Challenge, Practice), 7,200-second timeout window, Fastify + PGlite/PostgreSQL backend stack, and SEP-53 challenge + 15-minute HMAC session flow. |
| [`contracts/questar/src/`](contracts/questar/src/) (`lib.rs`, `storage.rs`, `types.rs`, `errors.rs`, `events.rs`, `test.rs`) | Written fresh from scratch on `soroban-sdk 30.0.0` (split across 6 modules vs. Quiza's single-file `contracts/quiza/src/lib.rs` on `soroban-sdk 26.1.1`). Reuses the core staking entrypoint model (`__constructor`, `stake`, `resolve`, `withdraw`, `claim_timeout`, `fund_pool`, `withdraw_pool`, `set_verifier`) and `pool`/`locked`/`owed` accounting concepts. |
| [`apps/api/`](apps/api/) (`src/*.ts`, `test/*.ts`, `data/questions.sample.json`) | Written fresh from scratch in TypeScript on Fastify 5 + PGlite/PostgreSQL + `@stellar/stellar-sdk 17.4.0`. Reuses the high-level REST endpoint concepts (`/api/challenge`, `/api/session`, `/api/round-questions`, `/api/verify-round`, `/api/daily-challenge`, `/api/leaderboard`, `/api/profile/:address`) and SEP-53 + 15-minute HMAC session design; zero code or trivia questions copied from Quiza. |
| [`src/`](src/) (`App.tsx`, `lib/*.ts`, `components/*.tsx`, `pages/*.tsx`, `styles.css`) & [`public/assets/`](public/assets/) | Written fresh from scratch in TypeScript (`src/lib/questarContract.ts`, React 19, Stellar Wallets Kit v2.8.0 with Varial/Freighter, `lucide-react` icons, and transparent Questar brain-Q logo assets in `public/assets/`). Reuses the high-level page & modal flow (`Home`, `Quiz`, `Results`, `Profile`, `History`, `Leaderboard`, `StakeModal`, `ShareModal`); zero components, CSS, or assets copied from Quiza. |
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
  - **Dec 16–17, 2026 (Phase 4 & Live API E2E):** Implemented the Fastify 5 + TypeScript backend API in [`apps/api/`](apps/api/) with PGlite/PostgreSQL storage, SEP-53 + 15-minute HMAC auth, 40-question committed sample bank + `QUESTIONS_PATH` / `QUESTIONS_JSON_BASE64` private bank loader with `NODE_ENV=production` refusal on sample-only, commit-before-serve on-chain verification, post-resolve-only reveal, Daily Challenge, Practice Mode, crash/timeout-safe settlement retry sweeper, 9 Vitest tests, and a complete live Testnet E2E staking round (Round #2 recorded in [`docs/TX-TRAIL.md`](docs/TX-TRAIL.md)).
  - **Dec 17–18, 2026 (Phase 5, UI Restyle & Wallet Hardening):** Built and restyled the Vite + React 19 + TypeScript web app in [`src/`](src/) with Stellar Wallets Kit (`VarialModule` / formerly Freighter first, plus SEP-53-compatible Testnet wallets), upfront Testnet passphrase & SEP-53 message-signing checks with on-screen error banners, transparent Questar wordmark/icon assets in [`public/assets/`](public/assets/), left sidebar + mobile bottom navigation, live Testnet contract stats (`House Pool`, `Locked Reserves`, `Stake Limits`), Stake & Win, Practice Mode, Daily Challenge, Leaderboard, dedicated `History` view, Profile (`withdraw` + 7,200s `claim_timeout`), browser Web Crypto SHA-256 reveal verification against on-chain `get_commitment`, and 13 Vitest client tests.
- **Concrete Technical Differences from Quiza:**
  1. **On-chain round commitment (`commit_round`), commit-before-serve & browser verification:** Questar adds verifier-only `commit_round(round_id, hash)` + `get_commitment` + `RoundCommitted` on-chain and rejects `resolve` on uncommitted rounds (`RoundNotCommitted`). `apps/api` commits the v1 canonical JSON SHA-256 hash and waits for on-chain confirmation before serving questions, reveals `(questions, answers, salt, canonicalJson)` **only** after on-chain `resolve` is confirmed (`GET /api/rounds/:roundId/reveal`), and the `Results` page independently recomputes `SHA-256(UTF-8(canonical_json))` in the browser via Web Crypto and compares it against `get_commitment(round_id)` fetched directly from Stellar Testnet. Quiza had no on-chain commitment or browser reveal verification.
  2. **Upfront `2.0x` reserve locking:** Questar moves `1.0x` from `pool` + `1.0x` player stake into `locked` (`2.0x`) on `stake`, preventing concurrent open rounds from oversubscribing the pool, and releases unused reserves on `resolve` or `claim_timeout`. Quiza locked only `1.0x` on `stake` and checked pool liquidity only at `resolve`.
  3. **One open round per `(player, token)`:** Questar enforces `DataKey::ActiveRound(player, token)` (cleared on `resolve` and `claim_timeout`). Quiza allowed unlimited open rounds per wallet.
  4. **Per-token stake limits & overflow-safe payout math:** Questar stores `[min_stake, max_stake]` per token (rejecting `max_stake > i128::MAX / 2`), derives `won` on-chain from `score` (`resolve(round_id, score)` instead of `(round_id, won, score)`), and computes `1.5x`/`1.2x` as `stake + stake / 2` and `stake + stake / 5` to eliminate intermediate `stake * 15` overflow.
  5. **Donation-safe solvency invariant & fee-on-transfer guard:** Questar enforces `token.balance(contract) >= pool + locked + owed` on every token-mutating entrypoint and verifies exact received transfer deltas. Quiza did not check live token balances or transfer deltas on-chain.
  6. **Strict timeout boundary, submission deadline sweeper & crash recovery:** Questar rejects `commit_round` and `resolve` at or after `7,200s` (`RoundExpired`) and transfers the 100% stake refund directly in `claim_timeout`. `apps/api` sets a submission deadline well inside 7,200s once questions are served, sweeps unsubmitted served rounds as `score = 0` (leaving unserved rounds untouched for `claim_timeout`), and reconciles on-chain `get_commitment` / `get_round` state before retrying after process restarts or timed-out transactions.
  7. **XLM-only scope, private bank production guard & Stellar Wallets Kit (Varial):** Questar is XLM-only on `soroban-sdk 30.0.0`, refuses to boot `apps/api` in `NODE_ENV=production` without a private bank (`QUESTIONS_PATH` or `QUESTIONS_JSON_BASE64`), and connects wallets in TypeScript via `@creit.tech/stellar-wallets-kit@2.8.0` (including Varial, formerly Freighter) instead of Quiza's plain JS Freighter-only bridge.

### Third-Party Libraries & Generated Code
- **Active project:**
  - Rust / Soroban ([`Cargo.toml`](Cargo.toml), [`contracts/questar/Cargo.toml`](contracts/questar/Cargo.toml)): `soroban-sdk 30.0.0` (plus transitive Rust crates locked in [`Cargo.lock`](Cargo.lock)).
  - Fastify API ([`apps/api/package.json`](apps/api/package.json)): `fastify 5`, `@fastify/cors`, `@fastify/rate-limit`, `@electric-sql/pglite`, `pg`, `@stellar/stellar-sdk 17.4.0`, `dotenv`, `typescript`, `tsx`, `vitest`, `eslint`, `typescript-eslint`.
  - Web Frontend ([`package.json`](package.json)): `react 19`, `react-dom 19`, `vite 6`, `typescript 5.8`, `vitest 3`, `@creit.tech/stellar-wallets-kit 2.8.0`, `@stellar/stellar-sdk 17.4.0`, `buffer 6`, `lucide-react`, `eslint`, `typescript-eslint`, `eslint-plugin-react-hooks`.
  - Node.js standard library only in [`scripts/dev-runner.js`](scripts/dev-runner.js).
- **Archived prototype ([`archive/`](archive/)):**
  - **Generated code:** [`archive/packages/questar-bindings/`](archive/packages/questar-bindings/) — TypeScript bindings generated by `stellar contract bindings typescript` (`stellar-cli 30.0.1`).
  - **Third-party libraries:** `soroban-sdk 30.0.0` (`archive/contracts/questar`); `express 5`, `@libsql/client`, `@stellar/stellar-sdk 17.4.0`, `cors`, `dotenv`, `typescript`, `eslint` (`archive/verifier`); `react 19`, `react-dom 19`, `vite 6`, `vitest 3`, `@creit.tech/stellar-wallets-kit`, `@stellar/stellar-sdk 17.4.0`, `buffer`, `typescript`, `eslint` (`archive/web`).

---

## Current Status: What Exists, What Is Unfinished, and What Is Mocked

| Area | Status | Notes |
| :--- | :--- | :--- |
| **Soroban Staking Contract (`contracts/questar/`)** | **Implemented & Live on Testnet** | Deployed at `CAPO6ZZKK3AKTUBQ7K7CCA64CWYCDWAJHUDSPRXWJ5LTGMQEQ5ADZXUF`, funded with `1,000 XLM` (`998 XLM` after Round #1 smoke test and Round #2 full API E2E), 25 Cargo tests passing, Clippy clean. |
| **Fastify 5 Backend API (`apps/api/`)** | **Implemented & Verified E2E on Testnet** | PGlite locally / Neon-ready PostgreSQL (`pg.Pool` SSL + reconnect retries) via `DATABASE_URL`, SEP-53 auth + 15-min HMAC sessions, XLM-only on-chain verification, `QUESTIONS_PATH` / `QUESTIONS_JSON_BASE64` private bank loader with `NODE_ENV=production` refusal on sample-only, multi-origin `CORS_ORIGIN`, rate limiting, commit-before-serve, single scoring, post-resolve-only reveal, Daily Challenge, Practice Mode, crash/timeout-safe retry sweeper. 12 Vitest tests passing. |
| **TypeScript Frontend (`src/`)** | **Implemented & Built (Phase 5)** | Vite + React 19 + TypeScript (`Home`, `Quiz`, `Results`, `Profile`, `History`, `Leaderboard`, `StakeModal`, `ShareModal`, `Navbar`, `src/lib/questarContract.ts`, `src/lib/wallet.ts`, `src/lib/api.ts`). Stellar Wallets Kit v2.8.0 (Varial / Freighter first, Testnet passphrase check & SEP-53 signing support), `lucide-react` icons, browser SHA-256 commitment verification, `withdraw`, and `claim_timeout`. 13 Vitest client tests passing; ESLint and `vite build` clean; **zero mock data in production builds**. |
| **Local Dev Runner (`scripts/dev-runner.js`)** | **Implemented & Verified** | Runs `apps/api` (`http://127.0.0.1:3001`) and root Vite frontend (`http://localhost:5173`) concurrently via `npm run dev`. |
| **Deployment Configs (`render.yaml`, `vercel.json`, `docs/DEPLOY.md`)** | **Ready for Hosting (Not Yet Deployed Live)** | Root `render.yaml` (`apps/api`, Node 22, Render free tier + Neon Postgres) and root `vercel.json` (frontend from repo root). Neon SSL/pool/reconnect, comma-separated `CORS_ORIGIN`, rate limiting, and `/health` are unit-tested locally (`apps/api/test/deploy.test.ts`); live Neon/Render/Vercel hosting has not been provisioned yet. |
| **Mocked / Sample / Test-Only Components** | **Test-only / Sample** | `apps/api/data/questions.sample.json` is a 40-question sample bank committed for local dev/tests only (`NODE_ENV=production` refuses to boot with it). `apps/api/test/helpers.ts` uses an in-memory `ChainClient` + `TestClock` for deterministic fault-injection unit tests (live Testnet E2E is verified separately in [`docs/TX-TRAIL.md`](docs/TX-TRAIL.md)). `contracts/questar/src/test.rs` uses Soroban `testutils` and a local `FeeToken` stub. The frontend (`src/`) has **no mock mode or mock data**. |

---

## Architectural Highlights

- **Soroban Staking Contract (`contracts/questar/`):**
  - Atomic `__constructor(admin, verifier)` prevents initialization front-running.
  - **On-chain round commitment (`commit_round(round_id, hash)`):** Verifier-only, once per round, only while open and before the 7,200-second timeout. `resolve(round_id, score)` rejects any round without an on-chain commitment (`RoundNotCommitted`).
  - Admin-configured per-token `[min_stake, max_stake]` bounds (`1–10 XLM`) plus a limit of one open round per `(player, token)` (cleared on `resolve` and `claim_timeout`) cap how much a single wallet can reserve at once; note that an attacker using many wallets can still reserve the pool.
  - Disabling a token via `set_token_allowed(token, false)` blocks **new stakes only**; `commit_round`, `resolve`, `withdraw`, `claim_timeout`, and `withdraw_pool` remain operational.
  - Each open round reserves its full `2.0x` maximum payout in `locked` (`stake` + `1.0x` house reserve from `pool`) and releases any unused reserve back to `pool` on `resolve(round_id, score)` or `claim_timeout(round_id)`.
  - Donation-safe per-token solvency invariant enforced on every token-mutating entrypoint:
    $$\text{Contract Balance} \ge \text{pool} + \text{locked} + \text{owed}$$
  - Automatic TTL extensions for instance storage, rounds, round commitments, active-round locks, token accounting, and `PlayerOwed` entries.
- **Fastify 5 Backend Verifier & Sweeper (`apps/api/`):**
  - **Non-Custodial SEP-53 Auth:** `GET /api/challenge` issues single-use nonces (5-min TTL, atomically consumed); `POST /api/session` verifies Ed25519 SEP-53 signatures and issues 15-minute HMAC-SHA256 Bearer tokens. Player secret keys are never requested or stored.
  - **Private Question Bank Isolation:** Production (`NODE_ENV=production`) requires `QUESTIONS_PATH` (e.g. a Render Secret File) or `QUESTIONS_JSON_BASE64` and refuses to boot if only the sample bank is present.
  - **On-Chain Verification & Commit-Before-Serve:** `POST /api/round-questions` verifies on-chain (`get_round`) that the round is `Open`, owned by the signed-in player, denominated in native XLM, and safely inside the 7,200s timeout window. It submits `commit_round(round_id, hash)`, waits for confirmation, and only then serves 10 sanitized questions (repeat calls return the identical questions).
  - **Single Scoring, Post-Resolve Reveal & Crash Recovery:** `POST /api/verify-round` scores atomically at most once; reveal (`GET /api/rounds/:roundId/reveal`) unlocks **only** after on-chain `resolve` is confirmed. Unsubmitted served rounds past `submission_deadline` are swept to `score = 0` with retries while unserved rounds remain eligible for 7,200s `claim_timeout`. Both `commit_round` and `resolve` inspect on-chain state before retrying after restarts or timed-out RPC calls.
- **TypeScript Web Frontend (`src/`):**
  - Connects Testnet wallets via **Stellar Wallets Kit** (including **Varial**, formerly Freighter) — never asks for or stores secret keys.
  - Independently recomputes `SHA-256(UTF-8(canonical_json))` in the browser via Web Crypto and compares it against `get_commitment(round_id)` read directly from Stellar Testnet on the `Results` page.
  - Exposes live `owed` XLM withdrawals (`withdraw`) and 7,200-second timeout countdown + `claim_timeout` refund recovery on `Home` and `Profile`.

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

## Game Modes & Payouts

| Game Mode | Mechanics | Status |
| :--- | :--- | :--- |
| **Stake & Win** | Stake **XLM** (`1–10 XLM`), pick a category (Mathematics, Geography, History, General Knowledge), and answer 10 timed questions. | **Live** (Contract + API + Web UI) |
| **Practice Mode** | Free-play mode with server-side scoring and no wallet popups or on-chain transactions. | **Live** (API + Web UI) |
| **Daily Challenge** | Synchronized set of 10 daily questions (deterministic by UTC date) competing on a global daily leaderboard. | **Live** (Contract + API + Web UI) |

### Payout Multipliers *(Enforced On-Chain in `contracts/questar/`)*

| Final Score (out of 10) | Payout Multiplier | Outcome |
| :--- | :--- | :--- |
| **10 / 10** | **2.0x** | Double your stake |
| **8 – 9 / 10** | **1.5x** | +50% net profit |
| **7 / 10** | **1.2x** | +20% net profit |
| **0 – 6 / 10** | **0.0x** | Stake retained in house liquidity pool |

---

## System Architecture

```mermaid
sequenceDiagram
    autonumber
    actor Player as Player (Stellar Wallets Kit / Varial)
    participant UI as Vite Frontend (React 19 + TS, :5173)
    participant API as Fastify API (:3001)
    participant DB as Database (PGlite / PostgreSQL)
    participant Contract as QuestarContract (Soroban Testnet)

    Note over Player,UI: 1. Stake & Session Auth
    Player->>Contract: stake(player, XLM, amount) [Wallet Kit]
    Contract-->>Player: RoundOpened (round_id, reserves 2.0x max_payout)
    Player->>API: GET /api/challenge?address=G...
    API-->>Player: Single-use nonce
    Player->>Player: Sign nonce via wallet (SEP-53)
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

    Note over Player,Contract: 3. Scoring, Settlement & Browser Reveal Verification
    Player->>API: POST /api/verify-round [Bearer token, round_id, answers]
    API->>API: Score once against server-side answer keys
    API->>Contract: resolve(round_id, score) [Verifier signer, requires commitment]
    Contract->>Contract: Release unused reserve to pool, credit owed
    Contract-->>API: RoundResolved (confirmed on-chain)
    API-->>UI: Score, payout, tx hash & reveal (questions, answers, salt, canonicalJson)
    UI->>Contract: get_commitment(round_id) [Read-only RPC]
    UI->>UI: Recompute Web Crypto SHA-256(canonicalJson) == on-chain commitment

    Note over Player,Contract: 4. Withdrawal or Timeout Recovery
    Player->>Contract: withdraw(player, XLM) [Wallet Kit]
    Contract->>Player: Transfer owed XLM payout
    Note over Player,Contract: If unresolved at >= 7,200s: claim_timeout(round_id) refunds 100% of stake
```

---

## Repository Layout

Only files and directories that currently exist in this repository are listed below:

```text
questar/
├── apps/
│   └── api/                        # Fastify 5 + TypeScript backend API
│       ├── data/
│       │   └── questions.sample.json  # 40-question sample bank (real bank gitignored)
│       ├── src/
│       │   ├── app.ts              # Fastify routes (auth, round-questions, verify-round, reveal, daily, practice, leaderboard, profile)
│       │   ├── auth.ts             # SEP-53 signature verification, single-use challenges & 15-min HMAC sessions
│       │   ├── config.ts           # Environment & timeout window validation (XLM-only)
│       │   ├── db.ts               # Dual PGlite (local) / PostgreSQL (prod) adapter & schema
│       │   ├── index.ts            # Server entrypoint (port 3001)
│       │   ├── questions.ts        # Private/sample/base64 question bank loader, v1 canonical hash & payout math
│       │   ├── settlement.ts       # Persistent settlement queue, retry sweeper & restart/timeout recovery
│       │   └── soroban.ts          # Soroban RPC client (`get_round`, `get_commitment`, `get_owed`, `commit_round`, `resolve`)
│       ├── test/
│       │   ├── api.test.ts         # 9 Vitest integration, security, sweeper & recovery tests
│       │   ├── deploy.test.ts      # 3 Vitest tests for Neon Postgres SSL/reconnect, CORS, /health & rate limit
│       │   └── helpers.ts          # In-memory ChainClient with fault injection & TestClock
│       ├── eslint.config.js        # ESLint 9 + typescript-eslint config
│       ├── package.json            # API dependencies & scripts
│       ├── tsconfig.json           # TypeScript strict config
│       └── vitest.config.ts        # Vitest runner config
├── archive/                        # Earlier sponsor-funded commit-reveal prototype (Dec 15–16, preserved intact)
│   ├── Cargo.toml                  # Standalone Cargo workspace for the archived contract
│   ├── render.yaml                 # Archived Render blueprint for archive/verifier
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
├── docs/                           # Deployment, screenshots & transaction records
│   ├── assets/
│   │   └── questar-dashboard.png   # Live desktop screenshot of the Testnet UI
│   ├── STAKING-DEPLOYMENT.md       # Testnet deployment, hash format & smoke test for questar-staking
│   ├── DEPLOY.md                   # Click-by-click Neon + Render + Vercel deployment guide
│   ├── DEPLOYMENTS.md              # Testnet deployment record for the archived sponsor-quest contract
│   └── TX-TRAIL.md                 # On-chain Testnet transaction trail (incl. "Staking flow" Round #2)
├── public/
│   └── assets/                     # Transparent Questar wordmark, brain-Q icon, favicon & hero graphic
│       ├── favicon.png             # 64x64 transparent brain-Q favicon
│       ├── hero-brain.png          # Deep cobalt brain-Q hero graphic
│       ├── logo-icon.png           # 512x512 square transparent brain-Q mark
│       └── logo-wordmark.png       # Transparent horizontal Questar wordmark
├── scripts/
│   ├── copy-questions-b64.ps1      # Copies Base64 of gitignored private question bank to clipboard without printing
│   ├── dev-runner.js               # Concurrent dev runner for apps/api (:3001) and Vite frontend (:5173)
│   ├── e2e-testnet.ps1             # Stellar CLI E2E script for the archived sponsor-quest contract
│   └── seed-demo-quest.ps1         # Demo quest seeder for the archived sponsor-quest contract
├── src/                            # Vite + React 19 + TypeScript web application
│   ├── components/
│   │   ├── Navbar.tsx              # Testnet/unaudited banner, nav links & Stellar Wallets Kit button
│   │   ├── ShareModal.tsx          # Shareable result summary & Stellar Expert link modal
│   │   └── StakeModal.tsx          # XLM-only stake modal (Stake & Win / Daily Challenge) & active round resume
│   ├── lib/
│   │   ├── api.ts                  # Typed REST client & 15-min sessionStorage session manager
│   │   ├── questarContract.ts      # Soroban RPC client, wallet signing bridge, timeout recovery & Web Crypto SHA-256 reveal verifier
│   │   ├── questarContract.test.ts # 7 Vitest tests for client math, Total Won, reveal verification, timeout & stake validation
│   │   ├── wallet.ts               # Stellar Wallets Kit v2.8.0 wrapper (Varial / Freighter first, Testnet & SEP-53 checks)
│   │   └── wallet.test.ts          # 6 Vitest tests for mocked Varial connect, wrong network, rejection & SEP-53 errors
│   ├── pages/
│   │   ├── History.tsx             # Player round history, tx links, timeout recovery & reveal verification launch
│   │   ├── Home.tsx                # Hero banner, live contract stats, Stake & Win, Practice, Daily Challenge & Top Players
│   │   ├── Quiz.tsx                # 10-question timed quiz UI for staked and practice rounds
│   │   ├── Results.tsx             # Score, payout, withdraw & browser SHA-256 vs on-chain commitment verification
│   │   ├── Leaderboard.tsx         # Daily Challenge & All-Time XLM leaderboards
│   │   └── Profile.tsx             # Wallet balance, Total Won, withdraw owed XLM, 7,200s claim_timeout & round history
│   ├── App.tsx                     # Root application state & flow orchestration
│   ├── main.tsx                    # React 19 entrypoint & Buffer polyfill
│   ├── styles.css                  # Responsive mobile-friendly dark UI styles
│   └── vite-env.d.ts               # Vite environment variable types
├── Cargo.toml                      # Root Cargo workspace (builds contracts/questar; excludes archive/)
├── eslint.config.js                # Root ESLint 9 + typescript-eslint + react-hooks config
├── index.html                      # Vite HTML entrypoint
├── LICENSE                         # MIT License
├── package.json                    # Root npm scripts & frontend dependencies
├── README.md                       # Project documentation (updated after each phase)
├── render.yaml                     # Render free-tier blueprint for apps/api (Node 22 + Neon Postgres)
├── tsconfig.json                   # Frontend TypeScript strict config
├── vercel.json                     # Vercel SPA deployment config (builds frontend from repo root)
├── vite.config.ts                  # Vite 6 build & dev server config
├── vitest.config.ts                # Frontend Vitest config
└── .env.example                    # Environment variable template (no secrets)
```

---

## How to Run What Exists Today

Every command below runs on a **fresh clone** with no private keys, Docker, external database, or local Stellar CLI identities required.

### Prerequisites

- **Node.js** `>= 20.0.0` and **npm** `>= 10.0.0`
- **Rust & Cargo** (`1.80+`) with `wasm32v1-none` (`rustup target add wasm32v1-none`) *(optional, for building/testing the contract)*
- **Stellar CLI** (`30.x`) *(optional, for building/querying the contract)*

### 1. Clone, Configure & Install

```powershell
git clone https://github.com/jotel-dev/questar.git
cd questar
Copy-Item .env.example .env

# Install frontend and API dependencies
npm ci
npm --prefix apps/api ci
```

### 2. Run the Full App Locally (API + Web UI)

`apps/api` automatically initializes an embedded **PGlite** database locally (no Docker or PostgreSQL needed) and falls back to `apps/api/data/questions.sample.json` in development:

```powershell
npm run dev
```

- **Web App:** `http://localhost:5173`
- **Fastify API:** `http://127.0.0.1:3001` (`GET /health`)

To sign live Testnet `commit_round` and `resolve` transactions locally, set `VERIFIER_SECRET_KEY` and `SESSION_HMAC_SECRET` in your local `.env` (never commit `.env`), and place your private question bank in gitignored `apps/api/data/questions.json` (or set `QUESTIONS_PATH` / `QUESTIONS_JSON_BASE64`; see [`docs/DEPLOY.md`](docs/DEPLOY.md)).

### 3. Run All Test Suites & Builds

```powershell
# 1. Frontend lint, client tests (13 Vitest tests) & production bundle
npm run lint
npm test
npm run build

# 2. Backend API lint, integration/deployment tests (13 Vitest tests) & TypeScript build
npm --prefix apps/api run lint
npm --prefix apps/api test
npm --prefix apps/api run build

# 3. Soroban staking contract tests (25 Cargo tests), Clippy & WASM build
cargo test
cargo clippy --all-targets -- -D warnings
stellar contract build
```

### 4. Inspect the Live Stellar Testnet Contract (Read-Only, No Keys Needed)

```powershell
$pub = "GDTYOAJRCPQE6SHHXP4XIDDLOVHGNA3IJTGS7FJVOI44MPIYIYWGQOEX"
$contract = "CAPO6ZZKK3AKTUBQ7K7CCA64CWYCDWAJHUDSPRXWJ5LTGMQEQ5ADZXUF"
$xlmSac = "CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC"
$rpc = "https://soroban-testnet.stellar.org"
$net = "Test SDF Network ; September 2015"

stellar contract invoke --id $contract --source-account $pub --rpc-url $rpc --network-passphrase $net --send=no -- get_config
stellar contract invoke --id $contract --source-account $pub --rpc-url $rpc --network-passphrase $net --send=no -- get_accounting --token $xlmSac
stellar contract invoke --id $contract --source-account $pub --rpc-url $rpc --network-passphrase $net --send=no -- get_commitment --round_id 2
```

### 5. Run Archived Prototype Tests (`archive/`)

```powershell
npm --prefix archive/packages/questar-bindings ci
npm --prefix archive/packages/questar-bindings run build
npm --prefix archive/verifier ci
npm --prefix archive/web ci

cargo test --manifest-path archive/Cargo.toml
npm run archive:verifier:test
npm run archive:web:test
```

---

## Deployed Smart Contracts (Stellar Testnet)

> **Unaudited & Testnet Only:** Public contract IDs and explorer links only — no private keys or secrets are stored in this repository. Full deployment details are in [`docs/STAKING-DEPLOYMENT.md`](docs/STAKING-DEPLOYMENT.md) and the live API E2E trail is in [`docs/TX-TRAIL.md`](docs/TX-TRAIL.md).

| Component | Status | Contract ID / Explorer |
| :--- | :--- | :--- |
| **Questar Staking Contract (`questar-staking`)** | **Live (Testnet, XLM Only)** | `CAPO6ZZKK3AKTUBQ7K7CCA64CWYCDWAJHUDSPRXWJ5LTGMQEQ5ADZXUF` — [Stellar Expert](https://stellar.expert/explorer/testnet/contract/CAPO6ZZKK3AKTUBQ7K7CCA64CWYCDWAJHUDSPRXWJ5LTGMQEQ5ADZXUF) |
| **Native XLM (Testnet SAC)** | **Configured & Funded** (`1–10 XLM`, live pool tracked on-chain) | `CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC` — [Stellar Expert](https://stellar.expert/explorer/testnet/contract/CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC) |
| **Archived Sponsor-Quest Contract (`questar`)** | Archived | `CDDSGRKHZQAZPYJIETYOET3IDW5TYP6FKZRLAAVCBUHVRGKOXP6BHKQ2` (see [`docs/DEPLOYMENTS.md`](docs/DEPLOYMENTS.md) and [`docs/TX-TRAIL.md`](docs/TX-TRAIL.md); not reused for staking) |

### Key Testnet Transactions (`questar-staking`)

- **Deploy + `__constructor`:** [`adb33088...`](https://stellar.expert/explorer/testnet/tx/adb3308830076e7f438d700fe86317a8f3b3944ba503a92e2d918fc811fb60d7)
- **Configure XLM (`1–10 XLM`):** [`b242ebe5...`](https://stellar.expert/explorer/testnet/tx/b242ebe509e23128e3c1aef67bcbc4a5ce53113ce0527e50a3f4fe10ba7015f8)
- **Fund XLM Pool (`1,000 XLM`):** [`36b2bab3...`](https://stellar.expert/explorer/testnet/tx/36b2bab3029f4fc61f21d293b1fcea2f886b34266b47ba5579af8ece4a5d676b)
- **Round #2 Live API E2E (`stake` -> `commit_round` -> `resolve` -> `withdraw`, verified reveal):**
  - `stake` (`2 XLM`): [`3057ef5d...`](https://stellar.expert/explorer/testnet/tx/3057ef5d15868242ff289790d8aad11bb776bfd51014ef55feefa184dcb85c42)
  - `commit_round`: [`0bb3896d...`](https://stellar.expert/explorer/testnet/tx/0bb3896d6a810de8c7fe3a42f6cf2ed4cea76fba8c1c19ceacd76fc569395a08)
  - `resolve` (`8/10 -> 1.5x / 3 XLM`): [`78460466...`](https://stellar.expert/explorer/testnet/tx/7846046655b115a9b53ae68bbd64d537d44a82172759cbe731bb7b14783d3619)
  - `withdraw` (`3 XLM`): [`b93a436f...`](https://stellar.expert/explorer/testnet/tx/b93a436f104c93f57845cf1eecd4672b6d9e0e524a4f73250b25ad2ff82d969c)

---

## License

This project is licensed under the [MIT License](LICENSE).
