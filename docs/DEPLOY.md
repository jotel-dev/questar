# Questar — Deployment Guide (Stellar Testnet)

Questar consists of three components:
1. **Soroban Contract** (`contracts/questar`) — deployed on Stellar Testnet (see `docs/DEPLOYMENTS.md`).
2. **Verifier Service** (`verifier/`) — Node/Express API that verifies SEP-53 player signatures, scores trivia answers, submits `submit_result` / `reveal` on-chain, and persists quest salts and single-use nonces in SQLite.
3. **Web App** (`web/`) — Vite + React + TypeScript SPA connecting via `@creit.tech/stellar-wallets-kit` (mock mode is disabled in production builds).

---

## Environment Variables (Names Only)

Never commit real secrets or `.env` files. Reference `verifier/.env.example` and `web/.env.example` for local templates.

### Verifier (`verifier/`)

| Variable Name | Required | Purpose |
| --- | --- | --- |
| `PORT` | Optional | HTTP listening port for Express. |
| `CORS_ORIGIN` | Required in prod | Allowed browser origin(s) for `/web` (comma-separated). |
| `VERIFIER_SECRET_KEY` | Required in prod | Testnet Ed25519 secret seed authorized as `quest.verifier` (secret; never commit or log). |
| `VERIFIER_DB_PATH` | Required in prod | File path for SQLite database (must reside on a persistent disk). |
| `STELLAR_RPC_URL` | Required in prod | Stellar Testnet Soroban RPC endpoint. |
| `STELLAR_NETWORK_PASSPHRASE` | Required in prod | Stellar Testnet network passphrase. |
| `QUESTAR_CONTRACT_ID` | Required in prod | Deployed Questar Soroban contract ID on Testnet. |
| `DRY_RUN` | Optional | Controls whether on-chain submission is dry-run or live. |
| `RATE_LIMIT_WINDOW_MS` | Optional | Fixed window length in milliseconds for per-IP rate limiting. |
| `RATE_LIMIT_MAX` | Optional | Maximum API requests per IP per window (`/health` is exempt). |

### Web (`web/`)

| Variable Name | Required | Purpose |
| --- | --- | --- |
| `VITE_QUESTAR_CONTRACT_ID` | Required | Deployed Questar Soroban contract ID on Testnet. |
| `VITE_STELLAR_RPC_URL` | Required | Stellar Testnet Soroban RPC endpoint. |
| `VITE_STELLAR_NETWORK_PASSPHRASE` | Required | Stellar Testnet network passphrase. |
| `VITE_VERIFIER_URL` | Required | Public HTTPS base URL of the deployed `/verifier` service. |
| `VITE_NATIVE_XLM_SAC_ID` | Optional | Override for the Stellar Testnet native XLM SAC contract ID. |
| `VITE_USE_MOCK` | Dev-only | Local development toggle only; ignored in production builds where mock mode is disabled. |

---

## 1. Deploy the Verifier to Render (`render.yaml`)

### Why a Persistent Disk Is Required for SQLite

The verifier uses SQLite (`better-sqlite3`) at `VERIFIER_DB_PATH` to store:
- Each quest's public questions, answer key, and **runtime-generated commitment salt** (required for scoring and post-deadline `reveal`).
- **Consumed single-use nonces** (required to block replay attacks across process restarts).

Render's container filesystem is ephemeral across restarts and redeploys. **You must attach a persistent disk** (configured in `render.yaml` at `/var/data` with `VERIFIER_DB_PATH` pointing inside that mount) or quest salts and replay-protection records will be lost on restart.

### Steps

1. In the Render Dashboard, choose **New → Blueprint** and connect this GitHub repository.
2. Render reads `render.yaml` at the repository root, which:
   - Builds `packages/questar-bindings` and `verifier` (`npm ci && npm run build`).
   - Starts the compiled server with `cd verifier && npm start`.
   - Mounts a persistent disk (`questar-verifier-sqlite`) for SQLite.
   - Configures health checks against `GET /health`.
3. In the Render service **Environment** settings, enter the two secret/deployment-specific variables marked `sync: false`:
   - `VERIFIER_SECRET_KEY` (your funded Testnet verifier secret seed)
   - `CORS_ORIGIN` (your deployed Vercel frontend URL)
4. Trigger a deploy and confirm `GET https://<your-verifier-host>/health` returns HTTP `200` with `"ok": true`, `"dryRun": false`, and your verifier's public key in `"verifierPublicKey"`.

---

## 2. Deploy the Web App to Vercel (`web/vercel.json`)

`web/vercel.json` configures the SPA fallback rewrite (`/(.*) -> /index.html`). Production builds (`vite build`) automatically disable and hide the local mock mode and wallet switcher.

### Steps

1. In the Vercel Dashboard, import this GitHub repository.
2. Set **Root Directory** to `web` (ensure **Include source files outside of the Root Directory in the Build Step** is enabled so `packages/questar-bindings` is available).
3. Configure Build & Output settings:
   - **Install Command**: `cd ../packages/questar-bindings && npm ci && npm run build && cd ../web && npm ci`
   - **Build Command**: `npm run build`
   - **Output Directory**: `dist`
4. Add the required `VITE_*` environment variables (`VITE_QUESTAR_CONTRACT_ID`, `VITE_STELLAR_RPC_URL`, `VITE_STELLAR_NETWORK_PASSPHRASE`, `VITE_VERIFIER_URL`, and optionally `VITE_NATIVE_XLM_SAC_ID`) in Vercel Project Settings → Environment Variables.
5. Deploy, then update `CORS_ORIGIN` on Render to include the final Vercel production URL and redeploy/restart the Render service.

---

## 3. Seed a Live Demo Quest for Judges

After the contract and verifier are live, run `scripts/seed-demo-quest.ps1` from PowerShell to fund a 14-day, 20-winner (1 XLM per pass) demo quest from `verifier/data/demo-quest.seed.json` using your funded `sponsor` CLI identity:

```powershell
# Against a deployed Render verifier (recommended for production):
powershell -ExecutionPolicy Bypass -File scripts\seed-demo-quest.ps1 -VerifierUrl "https://<your-verifier-host>"

# Or against the local gitignored SQLite database:
powershell -ExecutionPolicy Bypass -File scripts\seed-demo-quest.ps1
```

**Demo quest integrity note**: The 10 demo quest questions and answer key live in `verifier/data/demo-quest.seed.json` so judges can reproduce the setup, while the commitment salt is generated randomly at runtime and kept only in the gitignored SQLite database. For the demo quest, the integrity guarantee comes from the on-chain commit-reveal (`sha256(answers || salt) == answer_commit`), not from secrecy of the seed file.
