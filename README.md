# Questar — Stake. Play. Win.

Questar is a non-custodial XLM skill-gaming trivia application on **Stellar Testnet** built during the Dec 14–29, 2026 hackathon window. Players stake native XLM (`1–10 XLM`) into a Soroban liquidity-pool contract that locks the full `2.0x` maximum payout upfront, sign a SEP-53 challenge to authenticate with a Fastify 5 verifier API, receive 10 timed trivia questions only after the verifier's SHA-256 round commitment (`commit_round`) confirms on-chain, verify the revealed questions, answers, and salt directly in the browser via Web Crypto against on-chain `get_commitment`, and withdraw winnings (`1.2x` to `2.0x`) directly from the contract—with a 100% `claim_timeout` stake refund if a round ever goes unresolved for 7,200 seconds.

| Resource | Link / Identifier |
| :--- | :--- |
| **Live Frontend (Vercel)** | [https://questar-game.vercel.app](https://questar-game.vercel.app) |
| **Live API Health (Render + Neon)** | [https://questar-api.onrender.com/health](https://questar-api.onrender.com/health) |
| **Soroban Staking Contract (Testnet)** | `CAPO6ZZKK3AKTUBQ7K7CCA64CWYCDWAJHUDSPRXWJ5LTGMQEQ5ADZXUF` — [Stellar Expert](https://stellar.expert/explorer/testnet/contract/CAPO6ZZKK3AKTUBQ7K7CCA64CWYCDWAJHUDSPRXWJ5LTGMQEQ5ADZXUF) · [Stellar Lab](https://lab.stellar.org/r/testnet/contract/CAPO6ZZKK3AKTUBQ7K7CCA64CWYCDWAJHUDSPRXWJ5LTGMQEQ5ADZXUF) |
| **Native XLM SAC (Testnet)** | `CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC` — [Stellar Expert](https://stellar.expert/explorer/testnet/contract/CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC) |

> **Testnet & Security Notice:** Questar targets **Stellar Testnet** (`Test SDF Network ; September 2015`) with native **XLM only**. All smart contracts (active and archived) are **unaudited**—do not use mainnet funds. No private keys (`S...`) or secrets are committed to this repository.

## 30-Second Judge Walkthrough

1. **Connect Varial on Testnet:** Open [https://questar-game.vercel.app](https://questar-game.vercel.app), switch **Varial** (formerly Freighter) to **Stellar Testnet** (funded via Friendbot if needed), and click **Connect Wallet**. *(The free Render API may take up to a minute to wake from idle on the first request; opening [`/health`](https://questar-api.onrender.com/health) warms it immediately.)*
2. **Play Practice:** Click **Start Practice** in the **Practice Mode** card on **Home** to run a free, server-scored 10-question round with no wallet transactions.
3. **Stake 1 XLM:** Open **Stake & Win** (or **Daily Challenge**), choose `1 XLM` (limits `1–10 XLM`), approve the `stake` transaction in Varial, and sign the SEP-53 session prompt. The API verifies the open round on-chain, commits the SHA-256 hash via `commit_round`, confirms it on Testnet, and serves 10 timed questions.
4. **Verify fairness:** Submit your answers. Once `resolve(round_id, score)` confirms on-chain, the **Results** page unlocks the reveal (`questions`, `answers`, `salt`, `canonicalJson`) and automatically recomputes `SHA-256(UTF-8(canonicalJson))` in-browser via Web Crypto against live on-chain `get_commitment(round_id)` (click **Re-verify On-Chain**, or inspect any past round from **History** / **Profile**).
5. **Withdraw:** Score `7/10` or higher (`1.2x`, `1.5x`, or `2.0x`) and click **Withdraw** on **Results** or **Profile** to sign `withdraw(player, XLM)` and transfer owed XLM straight from the contract.

![Questar Dashboard on Stellar Testnet](docs/assets/questar-dashboard.png)

---

## Status & Known Limitations

| Component | Status | Details |
| :--- | :--- | :--- |
| **Soroban Staking Contract (`contracts/questar/`)** | **Live on Stellar Testnet** | Deployed at `CAPO6ZZKK3AKTUBQ7K7CCA64CWYCDWAJHUDSPRXWJ5LTGMQEQ5ADZXUF` (`soroban-sdk 30.0.0`, 20 exported functions, 25 Cargo tests passing, Clippy clean). Currently funded at `1,000 XLM` free pool (`round_count = 7`, `locked = 0`, `owed = 0`). |
| **Fastify 5 Backend API (`apps/api/`)** | **Live on Render + Neon Postgres** | Running at [https://questar-api.onrender.com/health](https://questar-api.onrender.com/health) (`db: "postgres"`, `questionBankSource: "private"`, 100-question private bank via `QUESTIONS_JSON_BASE64`). Dual PGlite (local) / PostgreSQL (prod) storage, SEP-53 + 15-min HMAC sessions, commit-before-serve, single scoring, post-resolve-only reveal, Daily Challenge, Practice Mode, crash/timeout-safe retry sweeper. 13 Vitest tests passing. |
| **React 19 + TypeScript Web App (`src/`)** | **Live on Vercel** | Running at [https://questar-game.vercel.app](https://questar-game.vercel.app). Light-theme sidebar + mobile navigation (`Home`, `Quiz`, `Results`, `Leaderboard`, `Profile`, `History`), Stellar Wallets Kit v2.8.0 (Varial first), live contract stats, in-browser Web Crypto SHA-256 commitment verification, one-click `withdraw`, and 7,200s `claim_timeout` recovery. 13 Vitest tests passing; zero mock data in production. |
| **Local Dev Runner (`scripts/dev-runner.js`)** | **Verified on Fresh Clone** | Runs `apps/api` (`http://127.0.0.1:3001`, embedded PGlite + 40-question sample bank) and Vite frontend (`http://localhost:5173`) concurrently via `npm run dev`. |

### Honest Limitations
- **Free-tier cold starts:** The hosted API runs on Render's free tier backed by free-tier Neon Postgres and may take up to a minute to wake after inactivity.
- **Trusted verifier & post-reveal verification:** The backend verifier is a trusted scorer that holds the private question bank and submits `resolve(round_id, score)`. On-chain `commit_round` locks the question set, answer key, and 32-byte salt before questions are served so the verifier cannot change them retroactively, but the commitment can be verified **only after** `resolve` confirms on-chain and the reveal payload is released.
- **Testnet only & unaudited:** Targets Stellar Testnet with native XLM only; all smart contracts are unaudited.
- **Multi-wallet pool reservation:** The contract enforces one open round per `(player, token)` and `1–10 XLM` bounds per round, limiting single-wallet lockups, though multiple distinct wallets could still reserve available house liquidity concurrently.

---

## What Is New on Stellar

1. **On-chain `commit_round` commitment & browser verification:** `commit_round(round_id, hash)` records a 32-byte SHA-256 commitment once per open round before expiry (`RoundCommitted` event) and `resolve(round_id, score)` rejects uncommitted rounds (`RoundNotCommitted`). `apps/api` confirms `commit_round` on-chain before serving questions, unlocks `GET /api/rounds/:roundId/reveal` only after `resolve` confirms, and the `Results` page recomputes `SHA-256(UTF-8(canonical_json))` in-browser with Web Crypto against live `get_commitment(round_id)`:
   ```json
   {"v":1,"round_id":"<decimal u64>","questions":[{"id":"<string>","prompt":"<string>","options":["<A>","<B>","<C>","<D>"]}],"answers":[0,2,1,3,0,1,2,0,3,1],"salt":"<64 lowercase hex chars>"}
   ```
2. **Upfront `2.0x` reserve locking & solvency invariant:** On `stake`, the contract moves the player's `1.0x` deposit plus a `1.0x` house reserve from `pool` into `locked` (`2.0x` max payout), preventing concurrent open rounds from oversubscribing the pool and releasing unused reserves back to `pool` on `resolve` or `claim_timeout`. Every token-mutating entrypoint verifies exact received transfer deltas and enforces the donation-safe invariant:
   $$\text{token.balance(contract)} \ge \text{pool} + \text{locked} + \text{owed}$$
3. **Non-custodial 7,200-second timeout refund:** If an open round is still unresolved at or after `created_at + 7,200` seconds, the contract rejects `commit_round` and `resolve` (`RoundExpired`), and the player can call `claim_timeout(round_id)` to receive a direct 100% stake refund while releasing the house reserve back to `pool`. The backend sweeper settles unsubmitted *served* rounds past `submission_deadline` (`300s`) as `score = 0` while leaving *unserved* rounds untouched for `claim_timeout`.
4. **Soroban SDK 30 / Protocol 30 tooling:** Built with `soroban-sdk 30.0.0`, `stellar-cli 30.0.1`, `rustc 1.96.1` (`wasm32v1-none`), and `@stellar/stellar-sdk 17.4.0`, using atomic `__constructor`, automatic instance/persistent TTL extensions, overflow-safe integer payout math (`stake + stake / 2`, `stake + stake / 5`), and on-chain score-derived payouts.
5. **Stellar Wallets Kit with Varial:** Uses `@creit.tech/stellar-wallets-kit@2.8.0` with `VarialModule` (formerly Freighter) prioritized alongside xBull, Lobstr, Hana, and Klever, adding upfront Testnet passphrase validation, SEP-53 message-signing compatibility checks (blocking wallets that lack `signMessage`), and clear on-screen error banners.

---

## Game Modes, Payouts & Flow

| Mode | Description |
| :--- | :--- |
| **Stake & Win** | Stake `1–10 XLM`, choose Mathematics, Geography, History, or General Knowledge, and answer 10 timed questions. |
| **Practice Mode** | Free-play mode scored server-side with no wallet popups or on-chain transactions. |
| **Daily Challenge** | Deterministic UTC-date 10-question quiz shared by all players on the daily leaderboard. |

**On-chain payout tiers (`contracts/questar/src/lib.rs`):** `10/10` → **2.0x** · `8–9/10` → **1.5x** · `7/10` → **1.2x** · `0–6/10` → **0.0x** (stake retained in house pool).

```mermaid
sequenceDiagram
    autonumber
    actor Player as Player (Stellar Wallets Kit / Varial)
    participant UI as Vite Frontend (React 19 + TS)
    participant API as Fastify API (apps/api)
    participant DB as Database (PGlite / Neon Postgres)
    participant Contract as QuestarContract (Soroban Testnet)

    Player->>Contract: stake(player, XLM, amount) [Wallet Kit]
    Contract-->>Player: RoundOpened (round_id, locks 2.0x reserve)
    Player->>API: GET /api/challenge?address=G... -> sign SEP-53 -> POST /api/session
    API-->>Player: 15-min HMAC Bearer token

    Player->>API: POST /api/round-questions [Bearer, roundId]
    API->>Contract: get_round(roundId) [verify Open, player, XLM, timeout window]
    API->>DB: Pick 10 questions + 32-byte salt, compute SHA-256 hash
    API->>Contract: commit_round(roundId, hash) [Verifier signer]
    Contract-->>API: RoundCommitted (confirmed on-chain)
    API-->>Player: 10 sanitized questions (answers & salt hidden)

    Player->>API: POST /api/verify-round [Bearer, roundId, answers]
    API->>Contract: resolve(roundId, score) [Verifier signer, requires commitment]
    Contract-->>API: RoundResolved (credits owed, releases unused reserve)
    API-->>UI: Score, payout, tx hashes & reveal payload
    UI->>Contract: get_commitment(roundId) [Read-only RPC]
    UI->>UI: Web Crypto SHA-256(canonicalJson) == on-chain commitment

    Player->>Contract: withdraw(player, XLM) [Wallet Kit]
    Contract->>Player: Transfer owed XLM (or claim_timeout at >= 7,200s for 100% refund)
```

---

## Transaction Evidence (Stellar Testnet)

Every transaction hash below is real on Stellar Testnet for contract `CAPO6ZZKK3AKTUBQ7K7CCA64CWYCDWAJHUDSPRXWJ5LTGMQEQ5ADZXUF`, pulled from [`docs/STAKING-DEPLOYMENT.md`](docs/STAKING-DEPLOYMENT.md), [`docs/TX-TRAIL.md`](docs/TX-TRAIL.md), and read-only Stellar Testnet Horizon/RPC queries for the live production rounds (#6 and #7).

| Context | Action | Signer | Transaction Hash (Stellar Expert) | Verified Outcome |
| :--- | :--- | :--- | :--- | :--- |
| **Deploy** | Upload WASM | `questar-admin` | [`5b01a74c...`](https://stellar.expert/explorer/testnet/tx/5b01a74c414975b4d9017bb20978f73c81d583bac4f600b2e0a873baaf1094df) | Uploaded optimized `questar.wasm` (`24,901` bytes, 20 functions) |
| **Deploy** | Deploy + `__constructor` | `questar-admin` | [`adb33088...`](https://stellar.expert/explorer/testnet/tx/adb3308830076e7f438d700fe86317a8f3b3944ba503a92e2d918fc811fb60d7) | Initialized contract with separate `admin` & `verifier`, `timeout = 7200s` |
| **Setup** | `set_token_config` | `questar-admin` | [`b242ebe5...`](https://stellar.expert/explorer/testnet/tx/b242ebe509e23128e3c1aef67bcbc4a5ce53113ce0527e50a3f4fe10ba7015f8) | Enabled native XLM SAC (`min = 1 XLM`, `max = 10 XLM`) |
| **Setup** | `fund_pool` | `questar-admin` | [`36b2bab3...`](https://stellar.expert/explorer/testnet/tx/36b2bab3029f4fc61f21d293b1fcea2f886b34266b47ba5579af8ece4a5d676b) | Funded house liquidity pool with `1,000 XLM` |
| **Round #1 (Smoke)** | `stake` | `questar-player` | [`f1ff6f46...`](https://stellar.expert/explorer/testnet/tx/f1ff6f4684c60b4d6733ddf926738d16b902c2a04dee3bace979157b02526575) | Staked `2 XLM`, locked `4 XLM` reserve |
| **Round #1 (Smoke)** | `commit_round` | `questar-verifier` | [`7cef340e...`](https://stellar.expert/explorer/testnet/tx/7cef340e27a69fe7b65c550ce9db82ddf7d2f02ffeb0d028aca788a5c51b37b8) | Committed `9c56acaa...4a74dae` on-chain |
| **Round #1 (Smoke)** | `resolve` | `questar-verifier` | [`9b24ecbf...`](https://stellar.expert/explorer/testnet/tx/9b24ecbfdd501c764c3ae600b5c97183d937aa70238c018ed82a3176819d48e0) | Score `8/10` → `3 XLM` (`1.5x`) owed, `1 XLM` returned to pool |
| **Round #1 (Smoke)** | `withdraw` | `questar-player` | [`b85e5bb1...`](https://stellar.expert/explorer/testnet/tx/b85e5bb196cd67f0befa14a191c6b19138ab63118e40b8545d30e19d04ffb55c) | Withdrew `3 XLM` from contract |
| **Round #2 (API E2E)** | `stake` | Test player | [`3057ef5d...`](https://stellar.expert/explorer/testnet/tx/3057ef5d15868242ff289790d8aad11bb776bfd51014ef55feefa184dcb85c42) | Staked `2 XLM`, locked `4 XLM` reserve |
| **Round #2 (API E2E)** | `commit_round` | Fastify API verifier | [`0bb3896d...`](https://stellar.expert/explorer/testnet/tx/0bb3896d6a810de8c7fe3a42f6cf2ed4cea76fba8c1c19ceacd76fc569395a08) | Committed `bb9b4adb...3fb8547` before serving 10 questions |
| **Round #2 (API E2E)** | `resolve` | Fastify API verifier | [`78460466...`](https://stellar.expert/explorer/testnet/tx/7846046655b115a9b53ae68bbd64d537d44a82172759cbe731bb7b14783d3619) | Score `8/10` → `3 XLM` (`1.5x`) owed; reveal hash matched on-chain |
| **Round #2 (API E2E)** | `withdraw` | Test player | [`b93a436f...`](https://stellar.expert/explorer/testnet/tx/b93a436f104c93f57845cf1eecd4672b6d9e0e524a4f73250b25ad2ff82d969c) | Withdrew `3 XLM` from contract |
| **Round #6 (Live Site)** | `stake` | Varial player | [`82acdc70...`](https://stellar.expert/explorer/testnet/tx/82acdc70f647cf14767650d619e7b188cf74e1a606b82195439284efdf7e1495) | Live Vercel UI staked `1 XLM`, locked `2 XLM` reserve |
| **Round #6 (Live Site)** | `commit_round` | Render API verifier | [`ed73662f...`](https://stellar.expert/explorer/testnet/tx/ed73662f16df4a194c3c5147c493b944d3a46f2169b11ce1bfaa1329b6a826f4) | Committed `39565740...4f7d7175` on-chain before serving questions |
| **Round #6 (Live Site)** | `resolve` | Render API verifier | [`2910894d...`](https://stellar.expert/explorer/testnet/tx/2910894d171614f4dac3da377a3c1ed2d22a030d27cd9576e30a9ca2e0d5889f) | Score `3/10` → `0 XLM` payout (`2 XLM` returned to pool); reveal hash matched |
| **Round #7 (Live Site)** | `stake` | Varial player | [`065b5538...`](https://stellar.expert/explorer/testnet/tx/065b55383da462d70ee35278cf2e985e5b3cc0d3748b8f6810bf935523ca082d) | Live Vercel UI staked `2 XLM`, locked `4 XLM` reserve |
| **Round #7 (Live Site)** | `commit_round` | Render API verifier | [`47f8d550...`](https://stellar.expert/explorer/testnet/tx/47f8d55018e86d9f3966c4b3c84aef4e79e0dab247570aab0e0bc67140750e31) | Committed `6769dcc6...180c50da` on-chain before serving questions |
| **Round #7 (Live Site)** | `resolve` | Render API verifier | [`c9ee27df...`](https://stellar.expert/explorer/testnet/tx/c9ee27dfbfe1dde6a4f1d34f1f405508b96b329aaf49ac73dc6f51a996df14da) | Score `8/10` → `3 XLM` (`1.5x`) owed; reveal hash matched on-chain |
| **Round #7 (Live Site)** | `withdraw` | Varial player | [`c81b30b2...`](https://stellar.expert/explorer/testnet/tx/c81b30b22345b865ab4ed1621b56119bed77355dc2f9a62fd5f06f5073619b43) | Live Vercel UI withdrew `3 XLM` (`owed = 0`, `pool = 1,000 XLM`) |

Verify live on-chain state read-only with no keys required:

```powershell
$pub = "GDTYOAJRCPQE6SHHXP4XIDDLOVHGNA3IJTGS7FJVOI44MPIYIYWGQOEX"
$contract = "CAPO6ZZKK3AKTUBQ7K7CCA64CWYCDWAJHUDSPRXWJ5LTGMQEQ5ADZXUF"
$xlmSac = "CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC"
$rpc = "https://soroban-testnet.stellar.org"
$net = "Test SDF Network ; September 2015"

stellar contract invoke --id $contract --source-account $pub --rpc-url $rpc --network-passphrase $net --send=no -- get_accounting --token $xlmSac
stellar contract invoke --id $contract --source-account $pub --rpc-url $rpc --network-passphrase $net --send=no -- get_round --round_id 7
stellar contract invoke --id $contract --source-account $pub --rpc-url $rpc --network-passphrase $net --send=no -- get_commitment --round_id 7
```

---

## Run It Locally

Verified on a **fresh clone** with no private keys, Docker, external database, or Stellar CLI identities required.

### Prerequisites
- **Node.js** `>= 20.0.0` and **npm** `>= 10.0.0`
- **Rust & Cargo** with `wasm32v1-none` (`rustup target add wasm32v1-none`) and **Stellar CLI** (`30.x`) *(optional, for contract tests and builds)*

### 1. Clone, Install & Configure

`apps/api` is a standalone npm package, so install dependencies at both the repo root and `apps/api`:

```powershell
git clone https://github.com/jotel-dev/questar.git
cd questar
Copy-Item .env.example .env

npm install
npm --prefix apps/api install
```

### 2. Start the API + Web App

```powershell
npm run dev
```

- **Web App:** `http://localhost:5173`
- **Fastify API:** `http://127.0.0.1:3001` (`GET /health`)

In development, `apps/api` automatically initializes an embedded **PGlite** database (`apps/api/.pglite`), generates an ephemeral session HMAC secret, and loads the 40-question committed sample bank (`apps/api/data/questions.sample.json`, `questionBankSource: "sample"`). In `NODE_ENV=production`, the server refuses to start without a private bank (`QUESTIONS_PATH` or `QUESTIONS_JSON_BASE64`) and `SESSION_HMAC_SECRET`. To sign live Testnet `commit_round` and `resolve` transactions locally, set `VERIFIER_SECRET_KEY` and `SESSION_HMAC_SECRET` in your local gitignored `.env` (see [`docs/DEPLOY.md`](docs/DEPLOY.md)).

### 3. Tests, Lints & Builds (Verified Pass Counts)

```powershell
# Frontend: 13 passed (src/lib/questarContract.test.ts [7], src/lib/wallet.test.ts [6])
npm test
npm run lint
npm run build

# Backend API: 13 passed (test/api.test.ts [10], test/deploy.test.ts [3])
npm --prefix apps/api test
npm --prefix apps/api run lint
npm --prefix apps/api run build

# Soroban Staking Contract: 25 passed (0 failed)
cargo test
cargo clippy --all-targets -- -D warnings
stellar contract build
```

---

## Pre-existing Work

*Audited against [`jotel-dev/Quiza`](https://github.com/jotel-dev/Quiza) (last commit `b4d6208`, Oct 10, 2026) and this repository's git history (starting Dec 15, 2026).*

- **Earlier project:** **Quiza** ([https://github.com/jotel-dev/Quiza](https://github.com/jotel-dev/Quiza)) is my earlier open-source project, last updated before the Dec 14–29, 2026 hackathon window.
- **Reused as design (zero copied code, trivia questions, or visual/audio assets):** A file-by-file audit against Quiza confirmed `0` copied code files, `0` reused trivia questions (across both the 40-question sample bank and the gitignored 100-question private bank), and `0` reused visual/audio assets. Reused design concepts are:
  - Product loop (*Stake. Play. Win.*), 4 trivia categories (`Mathematics`, `Geography`, `History`, `General Knowledge`), payout tiers (`2.0x` / `1.5x` / `1.2x` / `0.0x`), 3 modes (Stake & Win, Daily Challenge, Practice), and 7,200-second timeout concept.
  - Core staking contract entrypoint names (`__constructor`, `stake`, `resolve`, `withdraw`, `claim_timeout`, `fund_pool`, `withdraw_pool`, `set_verifier`) and `pool`/`locked`/`owed` accounting concepts.
  - Fastify + PGlite/PostgreSQL backend stack, high-level REST endpoint structure, and SEP-53 challenge + 15-minute HMAC session pattern.
  - High-level page/modal flow (`Home`, `Quiz`, `Results`, `Profile`, `Leaderboard`, `StakeModal`, `ShareModal`), concurrent dev-runner concept (`scripts/dev-runner.js`), standard Soroban release-profile Cargo flags, and standard MIT License text.
- **Written fresh during Dec 14–29, 2026:**
  - **Dec 15–16:** Built an initial sponsor-funded commit-reveal quest prototype (now in `archive/`), then pivoted to the XLM staking architecture and set up the root workspace, `.env.example`, and `scripts/dev-runner.js`.
  - **Dec 16:** Wrote the 6-module Soroban staking contract (`contracts/questar/src/{lib,storage,types,errors,events,test}.rs`) on `soroban-sdk 30.0.0` with `commit_round` enforcement, upfront `2.0x` reserve locking, one open round per `(player, token)`, per-token stake limits, overflow-safe payout math, donation-safe solvency invariant, fee-on-transfer checks, and 25 Cargo tests; deployed `CAPO6ZZKK3AKTUBQ7K7CCA64CWYCDWAJHUDSPRXWJ5LTGMQEQ5ADZXUF` on Testnet, funded `1,000 XLM`, and ran Smoke Test Round #1.
  - **Dec 17:** Built `apps/api/` in TypeScript (Fastify 5, dual PGlite/Neon Postgres adapter with SSL & reconnect retries, SEP-53 auth, 40-question sample bank, `QUESTIONS_PATH`/`QUESTIONS_JSON_BASE64` private bank loader with `NODE_ENV=production` refusal, commit-before-serve, post-resolve-only reveal, crash/timeout-safe retry sweeper, 13 Vitest tests), ran live Testnet E2E Round #2, built the Vite + React 19 + TypeScript frontend (`src/`) with Stellar Wallets Kit v2.8.0 and 13 client tests, and added `render.yaml`, `vercel.json`, and `docs/DEPLOY.md`.
  - **Dec 18:** Restyled the frontend into a responsive light-theme sidebar layout with transparent Questar brand assets (`public/assets/`), added the dedicated `History` view, hardened Varial (formerly Freighter) connection, Testnet passphrase checks, SEP-53 decoding, and error banners, deployed live to Vercel + Render + Neon Postgres, and verified live production Rounds #6 and #7 on-chain.
- **Third-party libraries & generated code:**
  - Active app: `soroban-sdk 30.0.0` (`contracts/questar/`); `fastify 5`, `@fastify/cors`, `@fastify/rate-limit`, `@electric-sql/pglite`, `pg`, `@stellar/stellar-sdk 17.4.0`, `dotenv`, `tsx`, `vitest`, `eslint` (`apps/api/`); `react 19`, `vite 6`, `typescript 5.8`, `vitest 3`, `@creit.tech/stellar-wallets-kit 2.8.0`, `@stellar/stellar-sdk 17.4.0`, `buffer`, `lucide-react`, `eslint` (root frontend).
  - Archived prototype (`archive/`): generated TypeScript bindings in `archive/packages/questar-bindings/` (`stellar-cli 30.0.1`), plus `soroban-sdk 30.0.0`, `express 5`, `@libsql/client`, and React 19 / Vite 6 dependencies.

---

## About `archive/`

The [`archive/`](archive/) directory preserves the earlier sponsor-funded commit-reveal trivia quest prototype (`create_quest` / `submit_result` / `claim` / `reveal` / `reclaim`, Testnet contract `CDDSGRKHZQAZPYJIETYOET3IDW5TYP6FKZRLAAVCBUHVRGKOXP6BHKQ2`, Express 5 + libSQL/Turso verifier, generated TypeScript bindings, and standalone React UI) built on Dec 15–16, 2026 at the start of the hackathon before pivoting to the non-custodial XLM staking pool architecture. It is kept intact for provenance and git transparency, excluded from the root Cargo workspace and active frontend/API builds, and documented separately in [`docs/DEPLOYMENTS.md`](docs/DEPLOYMENTS.md) and the top section of [`docs/TX-TRAIL.md`](docs/TX-TRAIL.md).

---

## License

This project is licensed under the [MIT License](LICENSE).
