# Questar Staking Contract — Stellar Testnet Deployment

All deployments and transactions below are on **Stellar Testnet only** (`Test SDF Network ; September 2015`). The contract is **unaudited**. Public addresses and contract IDs only — no private keys or secrets (`S...`) are stored in this repository.

## Contract Deployment Summary

| Field | Value |
| :--- | :--- |
| Network | Stellar Testnet (`Test SDF Network ; September 2015`) |
| Contract Alias | `questar-staking` *(separate from archived `questar` alias)* |
| Contract ID | `CB5BHIW2G27PP3XW6OHNT3B7IX6DCCVCQOPPKYNT7DNHLPZ5FPNDQDJA` |
| WASM SHA-256 | `4ceb3dfbeaa7c1987d6b937f21ff2cb7203d1dbb580a0fff35f8881720ada6d2` |
| WASM Size (optimized) | `22,182` bytes (`target/wasm32v1-none/release/questar.wasm`) |
| Git Commit | `3450e8a44220c86f47d3461a10faed0044a44718` |
| Toolchain | `stellar-cli 30.0.1`, `soroban-sdk 30.0.0`, `rustc 1.96.1` (`wasm32v1-none`) |
| Native XLM SAC ID | `CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC` |
| Testnet USDC SAC ID | `CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA` (`USDC:GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5`) |

### Explorer Links

- **Contract (Stellar Expert):** https://stellar.expert/explorer/testnet/contract/CB5BHIW2G27PP3XW6OHNT3B7IX6DCCVCQOPPKYNT7DNHLPZ5FPNDQDJA
- **Contract (Stellar Lab):** https://lab.stellar.org/r/testnet/contract/CB5BHIW2G27PP3XW6OHNT3B7IX6DCCVCQOPPKYNT7DNHLPZ5FPNDQDJA

## Public Testnet Role Addresses

| Role Alias | Public Address | Purpose |
| :--- | :--- | :--- |
| `questar-admin` | `GDTYOAJRCPQE6SHHXP4XIDDLOVHGNA3IJTGS7FJVOI44MPIYIYWGQOEX` | Contract admin (`__constructor`, token config, pool funding/withdrawal) |
| `questar-verifier` | `GANZW4D3QZBWKP5DA5D3I4EYPJK2QDQ6QBMFLO6ZFVIU2TDBD7BCMRJN` | Authorized off-chain verifier signer for `resolve(round_id, score)` |
| `questar-player` | `GBP7UNHPZ4BCZA7PP3VPIWMASOYYU5Y6HER5K54UB73FFD2BU4ME43UD` | Separate player identity used for on-chain smoke test |

## Deployment, Configuration & Smoke Test Transactions

| # | Action | Signer | Transaction Hash | Details |
| :--- | :--- | :--- | :--- | :--- |
| 1 | Upload WASM | `questar-admin` | [`3e397bf3...`](https://stellar.expert/explorer/testnet/tx/3e397bf32d812e9d234b5b2fe974efe20bef6d2b52798a0d843a5c1aea12bb13) | Uploaded optimized `questar.wasm` (`22,182` bytes) |
| 2 | Deploy + `__constructor` | `questar-admin` | [`ded7cfbb...`](https://stellar.expert/explorer/testnet/tx/ded7cfbb51a7b94a9f8d9051fbe371f3968fb5c601d458de8ab8814eb3294a6d) | Deployed `CB5BHIW2...` with `admin = questar-admin`, `verifier = questar-verifier`, `timeout_seconds = 7200` |
| 3 | `set_token_config` (XLM) | `questar-admin` | [`4452e000...`](https://stellar.expert/explorer/testnet/tx/4452e000e9282720a46f4d958276118ac75164fd85b8fa58210043c39329b7d4) | Enabled native XLM (`min_stake = 10000000` / 1 XLM, `max_stake = 100000000` / 10 XLM) |
| 4 | `fund_pool` (XLM) | `questar-admin` | [`6ec06468...`](https://stellar.expert/explorer/testnet/tx/6ec06468e310aa0fbe0915d9599d0af0fd93862624e7a6d7a3b2840f12bd3f4f) | Funded XLM house pool with `10000000000` stroops (`1,000 XLM`) |
| 5 | `set_token_config` (USDC) | `questar-admin` | [`d3078bd7...`](https://stellar.expert/explorer/testnet/tx/d3078bd760ce03200cfeb273b4551ce87f3bc145eea79fd043e6cb391edff25b) | Configured Testnet USDC (`min_stake = 10000000` / 1 USDC, `max_stake = 100000000` / 10 USDC; pool currently unfunded) |
| 6 | `change_trust` (USDC) | `questar-admin` | [`b45b8725...`](https://stellar.expert/explorer/testnet/tx/b45b87250c430596a206d12de728c972d7634a757913abf1ae0a361274214540) | Added Testnet USDC trustline on `questar-admin` so it can receive faucet USDC |
| 7 | `stake` (Smoke Test #1) | `questar-player` | [`df04fd34...`](https://stellar.expert/explorer/testnet/tx/df04fd34bf7cc5d4d8b65585b1203ca5f1f96d8ab07883f613eaa99802c1bba7) | Opened Round #1 with `2 XLM` (`20000000`); accounting moved to `pool = 998 XLM`, `locked = 4 XLM`, `owed = 0` |
| 8 | `resolve` (Smoke Test #1) | `questar-verifier` | [`3ebfb1d8...`](https://stellar.expert/explorer/testnet/tx/3ebfb1d839cf0e81fc3af92e382b320d298828a318806e10c560f139aabbaa5a) | Resolved Round #1 with `score = 8` (`1.5x` = `3 XLM` owed, `1 XLM` unused reserve released to `pool`) |
| 9 | `withdraw` (Smoke Test #1) | `questar-player` | [`4395a189...`](https://stellar.expert/explorer/testnet/tx/4395a1896b2ada357af8ac7aeb75f407ceaccb9b0f2add5dd8013f28257be1e3) | Player withdrew `3 XLM` (`30000000`) directly from the contract |

## Verified Post-Smoke-Test On-Chain State

- **Native XLM `get_accounting`:** `{"pool": "9990000000", "locked": "0", "owed": "0"}` (`999 XLM` available in house pool)
- **Testnet USDC `get_accounting`:** `{"pool": "0", "locked": "0", "owed": "0"}` *(unfunded until Testnet USDC is acquired and deposited)*
- **Round #1 (`get_round(1)`):** `status = 1` (`Resolved`), `score = 8`, `stake = 20000000`, `max_payout = 40000000`, `payout = 30000000`

## Funding the Testnet USDC Pool

The contract already has Testnet USDC configured (`min 1 USDC`, `max 10 USDC`), and `questar-admin` already has an active trustline for `USDC:GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5`.

To fund the USDC pool:
1. Open the Circle Testnet Faucet at https://faucet.circle.com/ and choose **Stellar Testnet** + **USDC**.
2. Paste the `questar-admin` public address: `GDTYOAJRCPQE6SHHXP4XIDDLOVHGNA3IJTGS7FJVOI44MPIYIYWGQOEX` and request Testnet USDC (repeat if needed; Circle drips small batches per request).
3. Deposit into the contract's USDC pool (example below funds `10 USDC` = `100000000` stroops; adjust `--amount` to match your balance with 7 decimals):
   ```powershell
   $admin = (stellar keys address questar-admin).Trim()
   stellar contract invoke `
     --id questar-staking `
     --source-account questar-admin `
     --network testnet `
     --send=yes `
     -- `
     fund_pool `
     --funder $admin `
     --token CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA `
     --amount 100000000
   ```
4. Verify with:
   ```powershell
   stellar contract invoke --id questar-staking --source-account questar-admin --network testnet --send=no -- get_accounting --token CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA
   ```
