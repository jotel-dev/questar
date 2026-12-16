# Questar Staking Contract — Stellar Testnet Deployment (XLM Only)

All deployments and transactions below are on **Stellar Testnet only** (`Test SDF Network ; September 2015`). The contract is **unaudited**. Public addresses and contract IDs only — no private keys or secrets (`S...`) are stored in this repository.

## Contract Deployment Summary

| Field | Value |
| :--- | :--- |
| Network | Stellar Testnet (`Test SDF Network ; September 2015`) |
| Contract Alias | `questar-staking` *(separate from archived `questar` alias)* |
| Contract ID | `CAPO6ZZKK3AKTUBQ7K7CCA64CWYCDWAJHUDSPRXWJ5LTGMQEQ5ADZXUF` |
| WASM SHA-256 | `fbe8d4db55b667b4e167c1a9850548e58afef32905814279929948bf4fbcba58` |
| WASM Size (optimized) | `24,901` bytes (`target/wasm32v1-none/release/questar.wasm`) |
| Toolchain | `stellar-cli 30.0.1`, `soroban-sdk 30.0.0`, `rustc 1.96.1` (`wasm32v1-none`) |
| Native XLM SAC ID | `CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC` |

### Explorer Links

- **Contract (Stellar Expert):** https://stellar.expert/explorer/testnet/contract/CAPO6ZZKK3AKTUBQ7K7CCA64CWYCDWAJHUDSPRXWJ5LTGMQEQ5ADZXUF
- **Contract (Stellar Lab):** https://lab.stellar.org/r/testnet/contract/CAPO6ZZKK3AKTUBQ7K7CCA64CWYCDWAJHUDSPRXWJ5LTGMQEQ5ADZXUF

## Public Testnet Role Addresses

| Role Alias | Public Address | Purpose |
| :--- | :--- | :--- |
| `questar-admin` | `GDTYOAJRCPQE6SHHXP4XIDDLOVHGNA3IJTGS7FJVOI44MPIYIYWGQOEX` | Contract admin (`__constructor`, XLM config, pool funding/withdrawal) |
| `questar-verifier` | `GANZW4D3QZBWKP5DA5D3I4EYPJK2QDQ6QBMFLO6ZFVIU2TDBD7BCMRJN` | Authorized verifier signer for `commit_round(round_id, hash)` and `resolve(round_id, score)` |
| `questar-player` | `GBP7UNHPZ4BCZA7PP3VPIWMASOYYU5Y6HER5K54UB73FFD2BU4ME43UD` | Separate player identity used for on-chain smoke test |

## Deployment, Configuration & Smoke Test Transactions

| # | Action | Signer | Transaction Hash | Details |
| :--- | :--- | :--- | :--- | :--- |
| 1 | Upload WASM | `questar-admin` | [`5b01a74c...`](https://stellar.expert/explorer/testnet/tx/5b01a74c414975b4d9017bb20978f73c81d583bac4f600b2e0a873baaf1094df) | Uploaded optimized `questar.wasm` (`24,901` bytes, 20 exported functions) |
| 2 | Deploy + `__constructor` | `questar-admin` | [`adb33088...`](https://stellar.expert/explorer/testnet/tx/adb3308830076e7f438d700fe86317a8f3b3944ba503a92e2d918fc811fb60d7) | Deployed `CAPO6ZZK...` with `admin = questar-admin`, `verifier = questar-verifier`, `timeout_seconds = 7200` |
| 3 | `set_token_config` (XLM) | `questar-admin` | [`b242ebe5...`](https://stellar.expert/explorer/testnet/tx/b242ebe509e23128e3c1aef67bcbc4a5ce53113ce0527e50a3f4fe10ba7015f8) | Enabled native XLM (`min_stake = 10000000` / 1 XLM, `max_stake = 100000000` / 10 XLM) |
| 4 | `fund_pool` (XLM) | `questar-admin` | [`36b2bab3...`](https://stellar.expert/explorer/testnet/tx/36b2bab3029f4fc61f21d293b1fcea2f886b34266b47ba5579af8ece4a5d676b) | Funded XLM house pool with `10000000000` stroops (`1,000 XLM`) |
| 5 | `stake` (Smoke Test #1) | `questar-player` | [`f1ff6f46...`](https://stellar.expert/explorer/testnet/tx/f1ff6f4684c60b4d6733ddf926738d16b902c2a04dee3bace979157b02526575) | Opened Round #1 with `2 XLM` (`20000000`); reserves `4 XLM` in `locked`, `pool` -> `998 XLM` |
| 6 | `commit_round` (Smoke Test #1) | `questar-verifier` | [`7cef340e...`](https://stellar.expert/explorer/testnet/tx/7cef340e27a69fe7b65c550ce9db82ddf7d2f02ffeb0d028aca788a5c51b37b8) | Committed SHA-256 hash `9c56acaaf5e9d3a33b7bf3765e9d9516899a15c08313536a252af86d44a74dae` for Round #1 |
| 7 | `resolve` (Smoke Test #1) | `questar-verifier` | [`9b24ecbf...`](https://stellar.expert/explorer/testnet/tx/9b24ecbfdd501c764c3ae600b5c97183d937aa70238c018ed82a3176819d48e0) | Resolved Round #1 with `score = 8` (`1.5x` = `3 XLM` owed, `1 XLM` unused reserve released to `pool`) |
| 8 | `withdraw` (Smoke Test #1) | `questar-player` | [`b85e5bb1...`](https://stellar.expert/explorer/testnet/tx/b85e5bb196cd67f0befa14a191c6b19138ab63118e40b8545d30e19d04ffb55c) | Player withdrew `3 XLM` (`30000000`) directly from the contract |

## Verified Post-Smoke-Test On-Chain State

- **Native XLM `get_accounting`:** `{"pool": "9990000000", "locked": "0", "owed": "0"}` (`999 XLM` available in house pool)
- **Round #1 `get_commitment(1)`:** `"9c56acaaf5e9d3a33b7bf3765e9d9516899a15c08313536a252af86d44a74dae"`
- **Round #1 `get_round(1)`:** `status = 1` (`Resolved`), `score = 8`, `stake = 20000000`, `max_payout = 40000000`, `payout = 30000000`

## Commitment Hash Format (v1)

Every committed round computes its 32-byte commitment hash as:

```text
hash = SHA-256(UTF-8(canonical_json))
```

where `canonical_json` is a compact JSON object (no extraneous whitespace, fixed key order):

```json
{"v":1,"round_id":"<decimal u64>","questions":[{"id":"<string>","prompt":"<string>","options":["<A>","<B>","<C>","<D>"]}],"answers":[0,2,1,3,0,1,2,0,3,1],"salt":"<64 lowercase hex chars (32 random bytes)>"}
```

- `v`: protocol version integer (`1`).
- `round_id`: on-chain round ID serialized as a base-10 string.
- `questions`: ordered array of the round's questions, each with exact key order `id`, `prompt`, `options` (4 strings).
- `answers`: ordered array of 0-based correct option indices (`0..=3`) matching `questions`.
- `salt`: 32 cryptographically random bytes encoded as 64 lowercase hexadecimal characters, generated server-side and kept secret until after `resolve`.

**Smoke Test #1 Reproducible Preimage:**
```json
{"v":1,"round_id":"1","questions":[{"id":"smoke-1","prompt":"2 + 2 = ?","options":["3","4","5","6"]}],"answers":[1],"salt":"0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef"}
```
SHA-256(UTF-8) = `9c56acaaf5e9d3a33b7bf3765e9d9516899a15c08313536a252af86d44a74dae` (matches `get_commitment(1)` on-chain).
