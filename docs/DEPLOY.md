# Questar — Click-by-Click Deployment Guide (Stellar Testnet, XLM Only)

This guide deploys the **Questar Staking** stack completely on free tiers:
1. **Soroban Staking Contract** (`contracts/questar/`) — already live on Stellar Testnet at `CAPO6ZZKK3AKTUBQ7K7CCA64CWYCDWAJHUDSPRXWJ5LTGMQEQ5ADZXUF` (see [`docs/STAKING-DEPLOYMENT.md`](STAKING-DEPLOYMENT.md)).
2. **Database** — **Neon Postgres** (free tier, TLS required, auto-scales to zero).
3. **Backend API** (`apps/api/`) — Fastify 5 + TypeScript on **Render** (`plan: free`, Node 22) using the root [`render.yaml`](../render.yaml).
4. **Web App** (`src/`) — Vite + React 19 + TypeScript SPA on **Vercel** from the **repository root** using the root [`vercel.json`](../vercel.json).

> **Security rule:** Never commit `.env` files, secret keys (`S...`), `SESSION_HMAC_SECRET`, `DATABASE_URL`, `QUESTIONS_JSON_BASE64`, or `apps/api/data/questions.json`. Only environment variable **names** appear in this guide.
>
> **Live deployment & verification:** This stack is live on Stellar Testnet at [`https://questar-game.vercel.app`](https://questar-game.vercel.app) (Vercel) and [`https://questar-api.onrender.com/health`](https://questar-api.onrender.com/health) (Render Free + Neon Postgres, reporting `"db": "postgres"` and `"questionBankSource": "private"`). Local PGlite, live Stellar Testnet RPC/contract transactions, `buildPostgresPoolConfig`, Neon suspend/reconnect retry logic, multi-origin CORS, rate limiting, and production sample-bank refusal are covered by automated tests (`npm --prefix apps/api test`, `npm test`).

*(Looking for the earlier Dec 15–16 sponsor-quest prototype? Its standalone deploy configs are preserved intact in [`archive/render.yaml`](../archive/render.yaml) and [`archive/web/vercel.json`](../archive/web/vercel.json).)*

---

## Environment Variable Reference (Names Only — No Values)

### Backend API (`apps/api/` on Render via root `render.yaml`)

| Variable Name | Set Where | Purpose |
| --- | --- | --- |
| `NODE_VERSION` | Pre-filled in `render.yaml` (`22`) | Node.js major version on Render. |
| `NODE_ENV` | Pre-filled in `render.yaml` (`production`) | Enforces strict startup checks: requires `SESSION_HMAC_SECRET` and a **private** question bank (refuses to start if only `questions.sample.json` is present). |
| `PORT` | Pre-filled / set by Render | Port the Fastify server binds on `0.0.0.0` (`PORT` takes precedence over `API_PORT`). |
| `DATABASE_URL` | **Render Dashboard (`sync: false`)** | Neon Postgres connection URI (`postgresql://...?sslmode=require`). Tables and indexes are created automatically on first start (`initSchema`). |
| `VERIFIER_SECRET_KEY` | **Render Dashboard (`sync: false`)** | Stellar Testnet secret key (`S...`) of the authorized `verifier` account (`GANZW4D3QZBWKP5DA5D3I4EYPJK2QDQ6QBMFLO6ZFVIU2TDBD7BCMRJN`) that signs `commit_round` and `resolve`. |
| `SESSION_HMAC_SECRET` | **Render Dashboard (`sync: false`)** | Random 32+ byte hex secret for signing 15-minute player Bearer session tokens. |
| `QUESTIONS_JSON_BASE64` | **Render Dashboard (`sync: false`)** | Base64-encoded UTF-8 JSON of your private question bank (copy silently with `scripts/copy-questions-b64.ps1`). Alternatively, mount a Render Secret File and set `QUESTIONS_PATH`. |
| `QUESTIONS_PATH` | Optional alternative to `QUESTIONS_JSON_BASE64` | Path to a private question bank file on disk (for example, a Render Secret File at `/etc/secrets/questions.json`). |
| `CORS_ORIGIN` | **Render Dashboard (`sync: false`)** | Comma-separated list of allowed frontend origins (no trailing slash needed; e.g. `https://<your-app>.vercel.app,http://localhost:5173`). |
| `STELLAR_RPC_URL` | Pre-filled in `render.yaml` | Stellar Testnet Soroban RPC endpoint (`https://soroban-testnet.stellar.org`). |
| `STELLAR_NETWORK_PASSPHRASE` | Pre-filled in `render.yaml` | `Test SDF Network ; September 2015`. |
| `QUESTAR_CONTRACT_ID` | Pre-filled in `render.yaml` | Deployed `questar-staking` contract ID (`CAPO6ZZKK3AKTUBQ7K7CCA64CWYCDWAJHUDSPRXWJ5LTGMQEQ5ADZXUF`). |
| `XLM_SAC_ID` | Pre-filled in `render.yaml` | Native Testnet XLM SAC (`CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC`). |
| `SUBMISSION_WINDOW_SECONDS` | Pre-filled in `render.yaml` (`300`) | Answer deadline in seconds after questions are served (`SUBMISSION_WINDOW_SECONDS + SETTLEMENT_BUFFER_SECONDS < 7200`). |
| `SETTLEMENT_BUFFER_SECONDS` | Pre-filled in `render.yaml` (`600`) | Safety margin before the 7,200-second on-chain timeout for verifier settlement retries. |
| `SWEEPER_INTERVAL_MS` | Pre-filled in `render.yaml` (`15000`) | Background interval for sweeping unsubmitted served rounds to `score = 0` and retrying pending settlements. |
| `RATE_LIMIT_MAX` | Pre-filled in `render.yaml` (`120`) | Max API requests per minute per IP (`/health` is exempt). |

### Web Frontend (`src/` on Vercel via root `vercel.json`)

| Variable Name | Required | Purpose |
| --- | --- | --- |
| `VITE_API_URL` | **Required** | Your live Render API HTTPS URL (`https://<your-service>.onrender.com`, no trailing slash). |
| `VITE_QUESTAR_CONTRACT_ID` | Optional (defaults to live Testnet ID) | `CAPO6ZZKK3AKTUBQ7K7CCA64CWYCDWAJHUDSPRXWJ5LTGMQEQ5ADZXUF`. |
| `VITE_XLM_SAC_ID` | Optional (defaults to Testnet XLM SAC) | `CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC`. |
| `VITE_STELLAR_RPC_URL` | Optional (defaults to Testnet RPC) | `https://soroban-testnet.stellar.org`. |
| `VITE_STELLAR_NETWORK_PASSPHRASE` | Optional (defaults to Testnet) | `Test SDF Network ; September 2015`. |

---

## Step 1: Create a Free Neon Postgres Database

1. Sign in at [neon.tech](https://neon.tech) and click **New Project**.
2. Name the project (e.g., `questar-testnet`), pick PostgreSQL 16+ and a region close to your Render region (e.g., US East / Ohio or Frankfurt), and click **Create Project**.
3. On the project dashboard, open **Connect** and copy the **Connection string** (either the pooled `-pooler` or direct endpoint, ending with `?sslmode=require`).
4. Keep this value ready for `DATABASE_URL` in Step 2. Do **not** paste it into any tracked file.
   - `apps/api/src/db.ts` automatically configures TLS for Neon, keeps the pool compact (`max: 5`, `min: 0`), handles idle pool socket closures when Neon scales to zero, retries transient compute-wake errors, and creates all tables/indexes automatically on first start (`CREATE TABLE IF NOT EXISTS`).

---

## Step 2: Deploy `apps/api` on Render Free Tier (`render.yaml`)

1. Make sure your latest commits are pushed to GitHub (`main` branch).
2. On your local Windows machine, copy your private question bank to the clipboard as Base64 **without printing it**:
   ```powershell
   powershell -ExecutionPolicy Bypass -File scripts\copy-questions-b64.ps1
   ```
3. In the [Render Dashboard](https://dashboard.render.com), click **New +** → **Blueprint**.
4. Connect your GitHub repository (`jotel-dev/questar`) and select branch `main`. Render reads the root `render.yaml` (`rootDir: apps/api`, `plan: free`, `NODE_VERSION: 22`, `healthCheckPath: /health`, build `npm ci --include=dev && npm run build`, start `npm start`).
5. Fill in the five `sync: false` environment variables prompted by Render:
   - `DATABASE_URL`: your Neon Postgres URI from Step 1.
   - `VERIFIER_SECRET_KEY`: your Testnet verifier secret key (`S...`).
   - `SESSION_HMAC_SECRET`: a random 32+ byte hex secret (e.g. generated locally with `node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"`).
   - `QUESTIONS_JSON_BASE64`: paste directly from your clipboard (`Ctrl+V` from step 2 above).
   - `CORS_ORIGIN`: temporarily set `http://localhost:5173` (you will add your Vercel URL in Step 3).
6. Click **Apply** and wait for the build and `/health` check to turn green.
7. Open `https://<your-render-service>.onrender.com/health` in your browser and confirm the JSON shows:
   - `"ok": true`
   - `"asset": "XLM"`
   - `"db": "postgres"`
   - `"questionBankSource": "private"`
   - `"questionCount"` matching your private bank (e.g. `100`), with **no secrets** present.
8. Copy your Render base URL (`https://<your-render-service>.onrender.com`, no trailing slash) for Step 3.

---

## Step 3: Deploy the Frontend (`src/`) on Vercel from the Repo Root

1. Open the [Vercel Dashboard](https://vercel.com) and click **Add New…** → **Project**.
2. Import your GitHub repository (`jotel-dev/questar`).
3. Keep **Root Directory** at the **repository root** (`.`). Vercel automatically picks up the root [`vercel.json`](../vercel.json) (`framework: vite`, `buildCommand: npm run build`, `outputDirectory: dist`, SPA rewrite `/(.*) -> /index.html`).
4. Expand **Environment Variables** and add:
   - `VITE_API_URL` = `https://<your-render-service>.onrender.com` (from Step 2)
   - *(Optional — defaults already match live Testnet)* `VITE_QUESTAR_CONTRACT_ID`, `VITE_XLM_SAC_ID`, `VITE_STELLAR_RPC_URL`, `VITE_STELLAR_NETWORK_PASSPHRASE`
5. Click **Deploy** and copy your live Vercel URL (`https://<your-app>.vercel.app`).
6. Return to **Render Dashboard → `questar-api` → Environment**, update `CORS_ORIGIN` to include your exact Vercel URL (comma-separated if you also allow local dev or preview domains):
   ```text
   https://<your-app>.vercel.app,http://localhost:5173
   ```
   Click **Save Changes** so Render redeploys with the updated CORS allowlist.
7. Open your live Vercel URL, confirm the Testnet-only banner and live XLM pool balance load, connect **Varial** (formerly Freighter) or another Stellar Testnet wallet via Stellar Wallets Kit, and run a Practice or Staked round.

---

## Troubleshooting

### 1. CORS Error in Browser Console (`No 'Access-Control-Allow-Origin' header`)
- **Cause:** The browser's exact origin (`scheme + host`, e.g. `https://questar-game.vercel.app`) is not listed in Render's `CORS_ORIGIN`, or you are testing a Vercel preview URL (`https://questar-game-git-...vercel.app`) that wasn't added to the comma-separated list.
- **Fix:** Add the exact origin(s) separated by commas in Render's `CORS_ORIGIN` variable (trailing slashes are stripped automatically by `parseCorsOrigins`), save, wait for Render to restart, and hard-refresh the browser.

### 2. First Request Times Out or Looks Like a Network Error (Cold Starts)
- **Cause:** Both **Render Free** (spins down after ~15 minutes of inactivity, ~30–50s wake-up) and **Neon Free** (suspends compute after ~5 minutes of inactivity, ~1–5s wake-up) cold-start on the first request.
- **Fix:** Open `https://<your-render-service>.onrender.com/health` once to warm both Render and Neon before demoing. `apps/api/src/db.ts` uses a 15-second connection timeout and automatic reconnect retries (`57P01`/`57P03`/`ECONNRESET`) so Neon wake-ups recover transparently without crashing the server.

### 3. Neon Postgres Connection or SSL Errors (`no pg_hba.conf entry`, `self-signed certificate`, `ETIMEDOUT`)
- **Cause:** `DATABASE_URL` is malformed (accidental quotes/spaces), missing credentials, or pointing at a revoked password / wrong host.
- **Fix:**
  - Re-copy the connection string from Neon **Connect** and make sure it includes `?sslmode=require` (no wrapping quotes).
  - Verify `/health` returns `"db": "postgres"`. If you ever test against a non-Neon Postgres server with a self-signed TLS certificate, you can set `PGSSL_REJECT_UNAUTHORIZED=false` in that host's env settings (not needed for Neon).

### 4. Startup Fails with `"Refusing to start in production without a private question bank"`
- **Cause:** `NODE_ENV=production` is set, and neither `QUESTIONS_JSON_BASE64` nor `QUESTIONS_PATH` (pointing to a non-sample file) is configured on the host (since `apps/api/data/questions.json` is gitignored).
- **Fix:** Run `powershell -ExecutionPolicy Bypass -File scripts\copy-questions-b64.ps1` locally, paste the clipboard value into `QUESTIONS_JSON_BASE64` in Render (or upload `questions.json` as a Render Secret File and set `QUESTIONS_PATH=/etc/secrets/questions.json`), and redeploy. If `QUESTIONS_JSON_BASE64` fails JSON validation, make sure no extra prefix/quotes were pasted around the Base64 string.
