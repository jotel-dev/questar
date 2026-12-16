# Questar — Click-by-Click Deployment Guide (Stellar Testnet — 100% Free Stack)

Questar deploys completely on free tiers with durable persistence:
1. **Soroban Contract** (`contracts/questar`) — deployed on Stellar Testnet (see `docs/DEPLOYMENTS.md`).
2. **Database** — **Turso** (hosted libSQL, Free Starter plan) storing quest questions, runtime-generated commitment salts, answer keys, and consumed single-use nonces durably across Render restarts/spin-downs.
3. **Verifier Service** (`verifier/`) — Node 22+ Express API on **Render** (`plan: free`, no persistent disk required) using `render.yaml` at the repository root.
4. **Web App** (`web/`) — Vite + React + TypeScript SPA on **Vercel** using `web/vercel.json` (production builds automatically disable and hide mock mode).

> **Security rule:** Never commit `.env` files, secret keys (`S...`), Turso auth tokens, or local `.db` files. Only environment variable **names** appear in this guide.

---

## Environment Variables (Names & Where Each Value Comes From)

### Verifier (`verifier/` on Render)

| Variable Name | Required | Where the Value Comes From |
| --- | --- | --- |
| `NODE_VERSION` | Pre-filled in `render.yaml` | Node major version (`22+`, matches `engines.node`). |
| `NODE_ENV` | Pre-filled in `render.yaml` | Production runtime mode (`production`). |
| `PORT` | Pre-filled in `render.yaml` | Listening port Render routes traffic to (the server binds `0.0.0.0:$PORT`). |
| `STELLAR_RPC_URL` | Pre-filled in `render.yaml` | Public Stellar Testnet Soroban RPC endpoint. |
| `STELLAR_NETWORK_PASSPHRASE` | Pre-filled in `render.yaml` | Standard Stellar Testnet network passphrase. |
| `QUESTAR_CONTRACT_ID` | Pre-filled in `render.yaml` | Deployed Testnet contract ID from `docs/DEPLOYMENTS.md`. |
| `DRY_RUN` | Pre-filled in `render.yaml` | Disables dry-run so verified scores submit on-chain. |
| `RATE_LIMIT_WINDOW_MS` | Pre-filled in `render.yaml` | Rate-limit window duration in milliseconds. |
| `RATE_LIMIT_MAX` | Pre-filled in `render.yaml` | Max API requests per IP per window (`/health` is exempt). |
| `TURSO_DATABASE_URL` | **Set in Render Dashboard** | Your Turso database `libsql://...` URL from Part 1 (for local offline dev/tests, `verifier/.env.example` uses a local `file:` URL). |
| `TURSO_AUTH_TOKEN` | **Set in Render Dashboard** | Read/write auth token generated for your Turso database in Part 1 (secret; leave blank only for local `file:` URLs). |
| `CORS_ORIGIN` | **Set in Render Dashboard** | Exact `https://...` origin(s) of your deployed Vercel web app (comma-separated if multiple). |
| `VERIFIER_SECRET_KEY` | **Set in Render Dashboard** | Secret seed (`S...`) of your funded Testnet `verifier` account (entered only in Render's secret env UI — never committed). |

### Web (`web/` on Vercel)

| Variable Name | Required | Where the Value Comes From |
| --- | --- | --- |
| `VITE_QUESTAR_CONTRACT_ID` | **Required** | Deployed Testnet contract ID from `docs/DEPLOYMENTS.md`. |
| `VITE_STELLAR_RPC_URL` | **Required** | Public Stellar Testnet Soroban RPC endpoint (see `web/.env.example`). |
| `VITE_STELLAR_NETWORK_PASSPHRASE` | **Required** | Standard Stellar Testnet network passphrase (see `web/.env.example`). |
| `VITE_VERIFIER_URL` | **Required** | Your live Render HTTPS service URL (`https://<service-name>.onrender.com`) from Part 2. |
| `VITE_NATIVE_XLM_SAC_ID` | Optional | Testnet native XLM SAC contract ID from `docs/DEPLOYMENTS.md` (already the default). |
| `VITE_USE_MOCK` | Dev-only | Ignored in production builds (`import.meta.env.PROD` forces live Testnet mode). |

---

## Part 1: Create a Free Turso (libSQL) Database & Token

### Option A: Turso Web Dashboard (no CLI install needed)

1. Sign up / log in at [turso.tech](https://turso.tech) (free Starter plan).
2. Click **Create Database**, name it (e.g., `questar-verifier`), pick a region close to your Render region, and click **Create**.
3. Open the new database and click **Connect** (or **Create Token**):
   - Copy the **Database URL** (`libsql://...`) — this will go into `TURSO_DATABASE_URL`.
   - Generate a **Read & Write** auth token (select no expiration or a duration longer than judging) and copy it — this will go into `TURSO_AUTH_TOKEN`.

### Option B: Turso CLI

1. Install the Turso CLI and run `turso auth login`.
2. Create the database: `turso db create questar-verifier`.
3. Fetch the connection URL (goes into `TURSO_DATABASE_URL`): `turso db show questar-verifier --url`.
4. Generate the auth token (goes into `TURSO_AUTH_TOKEN`): `turso db tokens create questar-verifier`.

*(The verifier creates its `quests` and `nonces` tables automatically on first request — no manual SQL migrations needed.)*

---

## Part 2: Deploy `/verifier` on Render Free Tier (`render.yaml`)

1. Push your `main` branch to GitHub.
2. Open the Render Dashboard and click **New +** → **Blueprint**.
3. Connect your GitHub repository (`jotel-dev/questar`) and select branch `main`.
4. Render detects `render.yaml` at the repo root (`plan: free`, no persistent disk, no `rootDir` override so `packages/questar-bindings` builds cleanly before `verifier`).
5. When prompted for the four `sync: false` environment variables:
   - `TURSO_DATABASE_URL` (from Part 1)
   - `TURSO_AUTH_TOKEN` (from Part 1)
   - `VERIFIER_SECRET_KEY` (your funded Testnet `verifier` secret seed)
   - `CORS_ORIGIN` (temporarily enter `http://localhost:5173`; update to your Vercel URL in Part 3 Step 7)
6. Click **Apply** and wait for the build to complete. Render runs:
   - Build: `cd packages/questar-bindings && npm ci --include=dev && npm run build && cd ../../verifier && npm ci --include=dev && npm run build`
   - Start: `cd verifier && npm start`
7. Open `https://<your-render-service>.onrender.com/health` and verify the JSON shows:
   - `"ok": true`
   - `"dryRun": false`
   - `"contractConfigured": true`
   - `"verifierPublicKey"` matching your `verifier` public address (`G...`).
8. Copy your live Render HTTPS base URL (no trailing slash) for Part 3.

---

## Part 3: Deploy `/web` on Vercel

1. Open the Vercel Dashboard and click **Add New…** → **Project**.
2. Import your GitHub repository (`jotel-dev/questar`).
3. Under **Root Directory**, click **Edit**, choose `web`, and keep **Include files outside the Root Directory in the Build Step** enabled (required so `packages/questar-bindings` is visible).
4. Expand **Build and Output Settings** and set:
   - **Framework Preset**: `Vite`
   - **Install Command**: `cd ../packages/questar-bindings && npm ci --include=dev && npm run build && cd ../web && npm ci`
   - **Build Command**: `npm run build`
   - **Output Directory**: `dist`
   *(SPA fallback routing is configured in `web/vercel.json`.)*
5. Expand **Environment Variables** and add:
   - `VITE_QUESTAR_CONTRACT_ID`
   - `VITE_STELLAR_RPC_URL`
   - `VITE_STELLAR_NETWORK_PASSPHRASE`
   - `VITE_VERIFIER_URL` (your Render HTTPS URL from Part 2 Step 8)
   - `VITE_NATIVE_XLM_SAC_ID` (optional)
6. Click **Deploy** and copy your live Vercel URL (`https://<your-app>.vercel.app`).
7. Return to **Render Dashboard → `questar-verifier` → Environment**, update `CORS_ORIGIN` to your exact Vercel URL (`https://<your-app>.vercel.app`), and click **Save Changes**.
8. Open your Vercel URL, confirm the top bar shows **Testnet Contract** (not Mock Mode), and connect Freighter (or another Stellar wallet) on Testnet.

---

## Part 4: Seed a Live 14-Day Demo Quest Against the Deployed Verifier

Run the seed script once against your live Render URL so the deployed verifier generates a fresh runtime salt, persists the 10-question Stellar demo quest in Turso, and binds it to the new on-chain quest funded by `sponsor`:

```powershell
powershell -ExecutionPolicy Bypass -File scripts\seed-demo-quest.ps1 -VerifierUrl "https://<your-render-service>.onrender.com"
```

**Demo quest integrity note:** The 10 demo quest questions and answer key live in `verifier/data/demo-quest.seed.json` so judges can run the project reproducibly, while the commitment salt is generated randomly at runtime and kept only in the Turso / gitignored local libSQL database. For the demo quest, the integrity guarantee comes from the on-chain commit-reveal (`sha256(answers || salt) == answer_commit`), not from secrecy of the seed file.

---

## Troubleshooting the 3 Most Likely Errors

### 1. Render `/api/nonce` or `/api/quests/seed-demo` returns `500` (`SERVER_ERROR` / `UNAUTHORIZED` from Turso)
- **Cause:** `TURSO_DATABASE_URL` or `TURSO_AUTH_TOKEN` is missing, malformed (e.g. accidental quotes/spaces), expired, or read-only.
- **Fix:** Verify `TURSO_DATABASE_URL` starts with `libsql://` (or `https://`) and generate a fresh **Read & Write** token for `TURSO_AUTH_TOKEN` in Turso, save in Render, and retry `GET /api/nonce`.

### 2. Browser console shows a CORS error (`No 'Access-Control-Allow-Origin' header`)
- **Cause:** `CORS_ORIGIN` in Render does not exactly match the browser origin (missing `https://`, trailing `/`, or testing a Vercel preview URL not listed in `CORS_ORIGIN`). Note also that Render Free cold-starts take ~30–50 seconds after 15 minutes of inactivity, which can look like a network/CORS error on the very first request until the service wakes up.
- **Fix:** Set `CORS_ORIGIN` to the exact origin(s), comma-separated (e.g. `https://questar.vercel.app,http://localhost:5173`), save, and warm `/health` before testing.

### 3. `GET /api/quests/<id>/questions` returns `404` or `/health` shows `"verifierPublicKey": null` / `"dryRun": true`
- **Cause:**
  - `404` on questions: The quest was created on-chain without registering/seeding it on the deployed Render verifier (so Turso does not have that `questId` yet).
  - `"verifierPublicKey": null`: `VERIFIER_SECRET_KEY` is missing or not a valid Stellar `S...` Ed25519 secret seed.
- **Fix:** Inspect `/health` on Render first, confirm `VERIFIER_SECRET_KEY` and `DRY_RUN=false`, then run `scripts\seed-demo-quest.ps1 -VerifierUrl "https://<your-render-service>.onrender.com"`.
