# Questar — Click-by-Click Deployment Guide (Stellar Testnet)

Questar has three parts:
1. **Soroban Contract** (`contracts/questar`) — already deployed on Stellar Testnet (see `docs/DEPLOYMENTS.md`).
2. **Verifier Service** (`verifier/`) — Node 22+ Express service deployed on **Render** using `render.yaml` at the repo root.
3. **Web App** (`web/`) — Vite + React + TypeScript SPA deployed on **Vercel** using `web/vercel.json`. Production builds automatically disable and hide local mock mode.

> **Security rule:** Never commit `.env` files, secret keys (`S...`), or SQLite `.db` files. Only variable **names** appear in this guide.

---

## Environment Variables (Names & Where Each Value Comes From)

### Verifier (`verifier/` on Render)

| Variable Name | Required | Where the Value Comes From |
| --- | --- | --- |
| `NODE_VERSION` | Pre-filled in `render.yaml` | Node major version (`22+`, required by `better-sqlite3@13` and `engines`). |
| `NODE_ENV` | Pre-filled in `render.yaml` | Production runtime mode (`production`). |
| `PORT` | Pre-filled in `render.yaml` | Listening port Render routes traffic to (the server binds `0.0.0.0:$PORT`). |
| `VERIFIER_DB_PATH` | Pre-filled in `render.yaml` | SQLite file path inside Render's mounted persistent disk directory (`/var/data/...`). |
| `STELLAR_RPC_URL` | Pre-filled in `render.yaml` | Public Stellar Testnet Soroban RPC endpoint. |
| `STELLAR_NETWORK_PASSPHRASE` | Pre-filled in `render.yaml` | Standard Stellar Testnet network passphrase. |
| `QUESTAR_CONTRACT_ID` | Pre-filled in `render.yaml` | Deployed Testnet contract ID from `docs/DEPLOYMENTS.md`. |
| `DRY_RUN` | Pre-filled in `render.yaml` | Set to disable dry-run so verified scores submit on-chain. |
| `RATE_LIMIT_WINDOW_MS` | Pre-filled in `render.yaml` | Rate-limit window duration in milliseconds. |
| `RATE_LIMIT_MAX` | Pre-filled in `render.yaml` | Max requests per IP per window (`/health` is exempt). |
| `CORS_ORIGIN` | **Set in Render Dashboard** | Exact `https://...` origin(s) of your Vercel web app (comma-separated if multiple). |
| `VERIFIER_SECRET_KEY` | **Set in Render Dashboard** | Secret seed (`S...`) of your funded Testnet `verifier` account (from your local Stellar CLI identity, entered only in Render's secret env UI — never committed). |

### Web (`web/` on Vercel)

| Variable Name | Required | Where the Value Comes From |
| --- | --- | --- |
| `VITE_QUESTAR_CONTRACT_ID` | **Required** | Deployed Testnet contract ID from `docs/DEPLOYMENTS.md`. |
| `VITE_STELLAR_RPC_URL` | **Required** | Public Stellar Testnet Soroban RPC endpoint (see `web/.env.example`). |
| `VITE_STELLAR_NETWORK_PASSPHRASE` | **Required** | Standard Stellar Testnet network passphrase (see `web/.env.example`). |
| `VITE_VERIFIER_URL` | **Required** | Your live Render service URL (`https://<service-name>.onrender.com`) from Part 1. |
| `VITE_NATIVE_XLM_SAC_ID` | Optional | Testnet native XLM SAC contract ID from `docs/DEPLOYMENTS.md` (already the default). |
| `VITE_USE_MOCK` | Dev-only | Ignored in production builds (`import.meta.env.PROD` forces live Testnet mode). |

---

## Part 1: Deploy `/verifier` on Render (Blueprint)

### Persistent Disk Plan Requirement

`render.yaml` attaches a 1 GB persistent disk at `/var/data` so SQLite retains runtime-generated quest salts, answer keys, and consumed single-use nonces across restarts and redeploys.

- **Required Render plan:** A paid compute instance — **Starter** ($7/month) plus the **1 GB Persistent Disk** ($0.25/GB/month) = **~$7.25/month** (under the free Hobby workspace). Render's **Free** web service tier does **not** support persistent disks and wipes local files on every redeploy or 15-minute idle spin-down.
- **Cheapest fallbacks if you do not want to pay for a Render persistent disk:**
  - **Lowest-cost persistent volume:** Run the same Node build on **Fly.io** (tiny 256 MB VM + 1 GB volume, roughly ~$2/month pay-as-you-go).
  - **$0 temporary demo fallback on Render Free:** Remove the `disk:` block in `render.yaml`, change `plan: free`, and set `VERIFIER_DB_PATH` to `/tmp/questar-verifier.db`. **Caveat:** SQLite resets whenever Render spins down or redeploys, so you must re-run `scripts/seed-demo-quest.ps1 -VerifierUrl ...` before demos and replay nonces will not survive restarts.
  - **$0 durable fallback (requires swapping the DB driver):** Replace `better-sqlite3` with a free external SQLite/Postgres host such as **Turso (libSQL)** or **Neon / Supabase Postgres** while keeping Render on `plan: free`.

### Click-by-Click Render Checklist

1. Push your `main` branch to GitHub.
2. Open the Render Dashboard and click **New +** → **Blueprint**.
3. Connect your GitHub repository (`jotel-dev/questar`) and select branch `main`.
4. Render detects `render.yaml` at the repo root (do **not** set a custom Root Directory — keeping repo root allows `buildCommand` to build `packages/questar-bindings` before `verifier`).
5. When prompted for the two `sync: false` environment variables:
   - Enter `VERIFIER_SECRET_KEY` (your funded Testnet `verifier` secret seed; never paste into git or chat).
   - Enter `CORS_ORIGIN` (temporarily enter `http://localhost:5173`; you will update it to your final Vercel URL in Part 2 Step 7).
6. Click **Apply** and wait for the build to finish. Render runs:
   - Build: `cd packages/questar-bindings && npm ci --include=dev --ignore-scripts && npm run build && cd ../../verifier && npm ci --include=dev --ignore-scripts && npm run build`
   - Start: `cd verifier && npm start`
7. Confirm deployment health by opening `https://<your-render-service>.onrender.com/health` in a browser. Verify the JSON response shows:
   - `"ok": true`
   - `"dryRun": false`
   - `"contractConfigured": true`
   - `"verifierPublicKey"` equal to your `verifier` public address (`G...`).
8. Copy your live Render HTTPS base URL (no trailing slash) for Part 2.

---

## Part 2: Deploy `/web` on Vercel

### Click-by-Click Vercel Checklist

1. Open the Vercel Dashboard and click **Add New…** → **Project**.
2. Import your GitHub repository (`jotel-dev/questar`).
3. Under **Root Directory**, click **Edit**, choose `web`, and keep **Include files outside the root directory in the Build Step** enabled (required so `packages/questar-bindings` is visible).
4. Expand **Build and Output Settings** and set:
   - **Framework Preset**: `Vite`
   - **Install Command**: `cd ../packages/questar-bindings && npm ci --include=dev --ignore-scripts && npm run build && cd ../web && npm ci`
   - **Build Command**: `npm run build`
   - **Output Directory**: `dist`
   *(SPA fallback routing is already configured in `web/vercel.json`.)*
5. Expand **Environment Variables** and add:
   - `VITE_QUESTAR_CONTRACT_ID`
   - `VITE_STELLAR_RPC_URL`
   - `VITE_STELLAR_NETWORK_PASSPHRASE`
   - `VITE_VERIFIER_URL` (the Render HTTPS URL from Part 1 Step 8)
   - `VITE_NATIVE_XLM_SAC_ID` (optional)
6. Click **Deploy** and wait for the production build to complete. Copy your live Vercel URL (`https://<your-app>.vercel.app`).
7. Go back to **Render Dashboard → `questar-verifier` → Environment**, update `CORS_ORIGIN` to your exact Vercel URL (`https://<your-app>.vercel.app`), and click **Save Changes** (Render restarts automatically).
8. Open your Vercel URL, confirm the top bar shows **Testnet Contract** (not Mock Mode), and connect Freighter (or another Stellar wallet) on Testnet.

---

## Part 3: Seed a Live 14-Day Demo Quest on the Deployed Verifier

Because your local SQLite database is gitignored and separate from Render's persistent disk, run the seed script once against your live Render URL so Render generates and stores the runtime salt on its persistent disk and binds it to the new on-chain quest:

```powershell
powershell -ExecutionPolicy Bypass -File scripts\seed-demo-quest.ps1 -VerifierUrl "https://<your-render-service>.onrender.com"
```

**Demo quest integrity note:** The 10 demo quest questions and answer key are stored in `verifier/data/demo-quest.seed.json` so judges can run the project reproducibly, while the commitment salt is generated randomly at runtime and stored only in the gitignored SQLite database. For the demo quest, the integrity guarantee comes from the on-chain commit-reveal (`sha256(answers || salt) == answer_commit`), not from secrecy of the seed file.

---

## Troubleshooting the 3 Most Likely Errors

### 1. Build fails with `tsc: not found` or `node-gyp` / `Could not find any Python installation`
- **Cause:** When `NODE_ENV=production` is set on Render, plain `npm ci` skips `devDependencies` (`typescript`, `@types/*`). Separately, npm 11's `npm ci` can spuriously invoke `node-gyp rebuild` on `better-sqlite3@13.2.0` even though it ships prebuilt N-API binaries with `gypfile: false`.
- **Fix:** Ensure Render uses `NODE_VERSION=22` and `npm ci --include=dev --ignore-scripts` in `buildCommand` (already configured in `render.yaml`).

### 2. Browser console shows a CORS error (`No 'Access-Control-Allow-Origin' header`)
- **Cause:** `CORS_ORIGIN` in Render does not exactly match the browser origin (common culprits: missing `https://`, a trailing `/`, or testing a Vercel preview URL when only the production domain is listed).
- **Fix:** Set `CORS_ORIGIN` in Render to the exact origin(s), comma-separated (e.g. `https://questar.vercel.app,http://localhost:5173`), save, and verify Render restarted.

### 3. `GET /api/quests/<id>/questions` returns `404` or `/health` shows `"verifierPublicKey": null` / `"dryRun": true`
- **Cause:**
  - `404` on questions: The quest was created on-chain without seeding/registering it against the deployed Render verifier, OR Render ran without a persistent disk and wiped SQLite on restart.
  - `"verifierPublicKey": null`: `VERIFIER_SECRET_KEY` is missing, has whitespace/quotes, or is not a valid Stellar `S...` Ed25519 secret seed.
- **Fix:** Check Render's `/health` JSON first, fix `VERIFIER_SECRET_KEY` / `DRY_RUN=false` and confirm the `/var/data` disk is mounted, then run `scripts\seed-demo-quest.ps1 -VerifierUrl "https://<your-render-service>.onrender.com"`.
