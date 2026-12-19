# Questar — Archived Sponsor-Quest Prototype Deployment (Stellar Testnet)

> **Archived prototype:** This record documents the earlier Dec 15–16 sponsor-funded quest prototype now preserved in [`archive/`](../archive/). For the **active** Questar XLM staking deployment (`CAPO6ZZKK3AKTUBQ7K7CCA64CWYCDWAJHUDSPRXWJ5LTGMQEQ5ADZXUF`), see [`docs/STAKING-DEPLOYMENT.md`](STAKING-DEPLOYMENT.md).

All deployments are **Stellar Testnet only** (`Test SDF Network ; September 2015`).

## Archived Testnet Deployment (`archive/contracts/questar/`)

| Field | Value |
| --- | --- |
| Network | Stellar Testnet (`Test SDF Network ; September 2015`) |
| Contract Alias | `questar` |
| Contract ID | `CDDSGRKHZQAZPYJIETYOET3IDW5TYP6FKZRLAAVCBUHVRGKOXP6BHKQ2` |
| WASM SHA-256 | `7bb1e90278c60e8df34371bc9841dc4ac78ed91d556f9bd63fcfce4001f52f8a` |
| WASM Size (optimized) | `20745` bytes (`target/wasm32v1-none/release/questar.wasm`) |
| Git Commit | `5c51e5085465db2b169c2823d217ec4d59427705` |
| Deploy Tx Hash | `373284ee635155fc17e49ba52a3d0e279366355abcfaa5c3a12abc45b84b3619` |
| WASM Upload Tx Hash | `19e820abf762514f141d41f2e77bb3564fbf9bbbe58de0f0c0308b9facc4ba62` |
| Native XLM SAC ID | `CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC` |
| Toolchain | `stellar-cli 30.0.1`, `soroban-sdk 30.0.0`, `rustc 1.96.1` (`wasm32v1-none`) |

## Public Testnet Role Addresses

| Role Alias | Public Address |
| --- | --- |
| `sponsor` | `GD6DRM2VW7TEW5WF52YXUGFBMUUURZHJHKQZ3SX4MDWOZARFG2SPMLXC` |
| `verifier` | `GDBCUYB523KWTXNDEJICTVSQAM672S6QJM43SDLARBK3WB5CPTGQSOSQ` |
| `player1` | `GBCRTQC6PHIPIIUPS26GGEASFDVDYGDHNJEKCRGVDNUI4LYLUANV6OS2` |

## Explorer Links

- **Contract (Stellar Lab)**: https://lab.stellar.org/r/testnet/contract/CDDSGRKHZQAZPYJIETYOET3IDW5TYP6FKZRLAAVCBUHVRGKOXP6BHKQ2
- **Contract (Stellar.Expert)**: https://stellar.expert/explorer/testnet/contract/CDDSGRKHZQAZPYJIETYOET3IDW5TYP6FKZRLAAVCBUHVRGKOXP6BHKQ2
- **Deploy Transaction**: https://stellar.expert/explorer/testnet/tx/373284ee635155fc17e49ba52a3d0e279366355abcfaa5c3a12abc45b84b3619
- **WASM Upload Transaction**: https://stellar.expert/explorer/testnet/tx/19e820abf762514f141d41f2e77bb3564fbf9bbbe58de0f0c0308b9facc4ba62

## Demo Quest Integrity Note

The 10-question Stellar Protocol 30 demo quest is seeded from `archive/verifier/data/demo-quest.seed.json` so judges can inspect the archived prototype reproducibly, while the commitment salt is generated at runtime and stored only in the gitignored SQLite database (`archive/verifier/data/questar-verifier.db`). For the demo quest, the integrity guarantee comes from the on-chain commit-reveal (`sha256(answers || salt) == answer_commit`), not from secrecy of the seed file.
