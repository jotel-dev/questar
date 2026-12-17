# Questar — Testnet End-to-End Transaction Trail

Produced by running `scripts/e2e-testnet.ps1 -DeadlineSeconds 120` against the
deployed Questar contract `CDDSGRKHZQAZPYJIETYOET3IDW5TYP6FKZRLAAVCBUHVRGKOXP6BHKQ2`
on Stellar Testnet using the native XLM Stellar Asset Contract
(`CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC`).

## Quest #1 Parameters

- **Answer key (UTF-8)**: `B,B,C,A` (`422c422c432c41`)
- **Salt (UTF-8)**: `questar-e2e-testnet-salt-v1` (`717565737461722d6532652d746573746e65742d73616c742d7631`)
- **Commitment (`sha256(answers || salt)`)**: `56526566fab33d13af2922176ec070e82716caf80d7139de69bb723eb78b86b8`
- **Reward per pass**: `10000000` stroops (`1 XLM`), `max_winners = 3`, `pass_threshold = 70`, `deadline = 1797337754`

## On-Chain Transactions

| # | Function | Signer Alias | Transaction Hash | What It Proves |
| --- | --- | --- | --- | --- |
| 1 | `create_quest` | `sponsor` | [`547a84e2c13349d3459b8bfb82ca6ce863cff1b0edc1956ef2648c83d9bbf5fc`](https://stellar.expert/explorer/testnet/tx/547a84e2c13349d3459b8bfb82ca6ce863cff1b0edc1956ef2648c83d9bbf5fc) | Sponsor deposited `30000000` stroops (3 XLM) into Quest #1 with exact deposit-delta verification and SHA-256 answer commitment. |
| 2 | `submit_result` | `verifier` | [`d751312cefcfcb68b9c8cf50d3951a91bc0bb4345f6505b6972329de40c4267e`](https://stellar.expert/explorer/testnet/tx/d751312cefcfcb68b9c8cf50d3951a91bc0bb4345f6505b6972329de40c4267e) | Authorized `verifier` posted passing score `90` for `player1` before the deadline and reserved 1 XLM (`passed: true, reserved: true`). |
| 3 | `claim` | `player1` | [`8968538b6ff08e925efc85b3b22cd8d5cc07d3d9654af051d6770444c821a41a`](https://stellar.expert/explorer/testnet/tx/8968538b6ff08e925efc85b3b22cd8d5cc07d3d9654af051d6770444c821a41a) | `player1` claimed their reserved `10000000` stroops (1 XLM) payout directly from the contract via native XLM SAC. |
| 4 | `reveal` | `sponsor` | [`7e2dfaac039420e5f8cebf19077b061f10dc1cd608943bb461a74c8dc880980c`](https://stellar.expert/explorer/testnet/tx/7e2dfaac039420e5f8cebf19077b061f10dc1cd608943bb461a74c8dc880980c) | After the deadline, the contract verified `sha256(answers \|\| salt) == answer_commit` and emitted `AnswersRevealed`. |
| 5 | `reclaim` | `sponsor` | [`b9af561227967334542b049b4ba5f1c2c71ee60b9bedf2a24e13d62f94b5ee95`](https://stellar.expert/explorer/testnet/tx/b9af561227967334542b049b4ba5f1c2c71ee60b9bedf2a24e13d62f94b5ee95) | After the deadline, `sponsor` recovered the uncommitted `20000000` stroops (2 XLM) while keeping `remaining_pool` and `unclaimed_owed` balanced at `0`. |

## Negative Tests (Rejected Before Submission)

Soroban RPC preflight simulation rejects failing calls before ledger submission; both negative cases failed as expected with non-zero exit codes:

1. **Double `claim` by `player1`** (exit code `1`):
   - Command: `stellar contract invoke --id questar --source-account player1 --network testnet --send=yes -- claim --quest_id 1 --player player1`
   - Observed error: `error: transaction simulation failed: HostError: Error(Contract, #13)` (`Error::AlreadyClaimed`)
   - Proves a passing winner cannot withdraw a reward twice.
2. **`submit_result` signed by non-verifier `sponsor`** (exit code `1`):
   - Command: `stellar contract invoke --id questar --source-account sponsor --network testnet --send=yes -- submit_result --quest_id 1 --player sponsor --score 100`
   - Observed error: `error: Missing signing key for account GDBCUYB523KWTXNDEJICTVSQAM672S6QJM43SDLARBK3WB5CPTGQSOSQ`
   - The CLI refused to sign for the verifier address, showing the contract requires verifier authorization; contract-level rejection is covered by the unit test `test_auth_failure_submit_result_non_verifier`.

## Final On-Chain State (`get_quest(1)`)

```json
{
  "answer_commit": "56526566fab33d13af2922176ec070e82716caf80d7139de69bb723eb78b86b8",
  "deadline": 1797337754,
  "id": 1,
  "max_winners": 3,
  "pass_threshold": 70,
  "reclaimed": true,
  "remaining_pool": "0",
  "revealed": true,
  "reward_per_pass": "10000000",
  "sponsor": "GD6DRM2VW7TEW5WF52YXUGFBMUUURZHJHKQZ3SX4MDWOZARFG2SPMLXC",
  "token": "CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC",
  "unclaimed_owed": "0",
  "verifier": "GDBCUYB523KWTXNDEJICTVSQAM672S6QJM43SDLARBK3WB5CPTGQSOSQ",
  "winners_claimed": 1,
  "winners_reserved": 1
}
```

## App flow

Executed end-to-end on Stellar Testnet against deployed contract `CDDSGRKHZQAZPYJIETYOET3IDW5TYP6FKZRLAAVCBUHVRGKOXP6BHKQ2` using the generated TypeScript bindings (`packages/questar-bindings`, `@stellar/stellar-sdk@17.4.0`), the Express `/verifier` service (`POST /api/quests/seed-demo`, `POST /api/quests/:draftId/bind`, `GET /api/quests/:id/questions`, `GET /api/nonce`, `POST /api/verify`), and the 10-question Stellar Protocol 30 demo quest from `verifier/data/demo-quest.seed.json` (with a runtime-generated random salt stored only in the gitignored SQLite database).

- **Quest #2**: `"Stellar Protocol 30 & Soroban Mastery (10 Questions)"`
- **Commitment (`sha256(answers || runtime_salt)`)**: `dba04af1203af00f83faf1b85a4b1e02089b74e57dac31859bee04b51337b4d7`
- **Demo quest integrity note**: The 10 demo quest questions and answers are checked into `verifier/data/demo-quest.seed.json` so judges can run the project reproducibly, while the commitment salt is generated at runtime and stored only in the gitignored SQLite database. For the demo quest, the integrity guarantee comes from the on-chain commit-reveal (`sha256(answers || salt) == answer_commit`), not from secrecy of the seed file.

| # | Step | Flow / Signer | Transaction Hash | What It Proves |
| --- | --- | --- | --- | --- |
| 1 | `create_quest` | App (`questar-bindings` `Client`, Sponsor `GCGY3TEQA646WW7PEBO5Z2CDT5JSWTGIKTZMKSKBXUWUTZW5PLIPYJ64`) | [`83f4b88d9b854f35ec6b512eb1046ffa7a394e67dee2ea7c983ad5eeeba3f350`](https://stellar.expert/explorer/testnet/tx/83f4b88d9b854f35ec6b512eb1046ffa7a394e67dee2ea7c983ad5eeeba3f350) | Sponsor created Quest #2 (2 max winners, `10000000` stroops / 1 XLM per pass, threshold 70) via generated TS bindings with the verifier's runtime-salted SHA-256 commitment. |
| 2 | `submit_result` | Verifier service (`POST /api/verify`, Verifier `GBDTLL4OTFQCDQ3IETZXXRHVCJA73AAMN6NQ2LGJENOY4YJ3SCLBXYLC`) | [`51d0558ea33d3c049665d2fb9c99e5b78f76af9816ee938d58e05bccf018f9cd`](https://stellar.expert/explorer/testnet/tx/51d0558ea33d3c049665d2fb9c99e5b78f76af9816ee938d58e05bccf018f9cd) | Verifier validated the player's SEP-53 signature over `"questar:verify:2:<nonce>"`, consumed the single-use nonce in SQLite, scored 10/10 (`100`), and submitted `submit_result` on-chain. |
| 3 | `claim` | App (`questar-bindings` `Client`, Player `GD3AAYDS4OKTU4JK4NWVLUKCHAHLZPBA7XLEL467BWB6Y3YG2OYGZUDB`) | [`e2ecb3a4b25135bb908e21ff76666c9b80d13a6fdf57dd22b4bc369da790fff1`](https://stellar.expert/explorer/testnet/tx/e2ecb3a4b25135bb908e21ff76666c9b80d13a6fdf57dd22b4bc369da790fff1) | Player claimed `10000000` stroops (1 XLM) on-chain via generated TS bindings; final state verified `winners_reserved: 1`, `winners_claimed: 1`, `remaining_pool: "10000000"`, `unclaimed_owed: "0"`. |

## Live Demo Quest (14-Day Judge Pool)

Created via `scripts/seed-demo-quest.ps1` from `verifier/data/demo-quest.seed.json` (10 Stellar Protocol 30 questions, runtime-generated salt stored only in the gitignored SQLite database) so judges can play and claim on Stellar Testnet.

- **Quest #3**: `"Stellar Protocol 30 & Soroban Mastery (10 Questions)"`
- **Commitment (`sha256(answers || runtime_salt)`)**: `6b8da2fb3259f050de33b6be1188242c5141ef2faf15e30b7c7c3857cddf4c96`
- **Pool & Terms**: `20` max winners × `10000000` stroops (`1 XLM` per pass) = `200000000` stroops (`20 XLM`), `pass_threshold = 70%`, `deadline = 1798563353` (+14 days)

| # | Step | Signer Alias | Transaction Hash | What It Proves |
| --- | --- | --- | --- | --- |
| 1 | `create_quest` | `sponsor` | [`06c23ba2761f9a4ce48409d903d15c7a5826660f8e32eb3141a493f04637066e`](https://stellar.expert/explorer/testnet/tx/06c23ba2761f9a4ce48409d903d15c7a5826660f8e32eb3141a493f04637066e) | Funded live 14-day Quest #3 with `200000000` stroops (20 XLM) for 20 winners (1 XLM each), bound to `verifier` (`GDBCUYB523KWTXNDEJICTVSQAM672S6QJM43SDLARBK3WB5CPTGQSOSQ`) and runtime-salted SHA-256 commitment. |

---

## Staking flow

Executed end-to-end on Stellar Testnet against the deployed `questar-staking` contract `CAPO6ZZKK3AKTUBQ7K7CCA64CWYCDWAJHUDSPRXWJ5LTGMQEQ5ADZXUF` (XLM SAC `CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC`) through the Phase 4 Fastify API (`apps/api/`) backed by the gitignored private 100-question bank (`questionBankSource: "private"`).

- **Fresh Friendbot-funded test player (stored outside repo):** `GD5VIRV24ABWZK346IIBHCGLLIMXJTWNUFMKEYHHL7OLGX2IJD6G7WP2`
- **Round ID:** `2` (`Mathematics`, stake `20000000` stroops / `2 XLM`, score `8 / 10` -> `1.5x` payout = `30000000` stroops / `3 XLM`)
- **On-chain `get_commitment(2)`:** `bb9b4adb538a896769972ca8c897963cebbaa0f0ab973b50f6baf973c3fb8547`
- **Recomputed `SHA-256(UTF-8(reveal.canonicalJson))` from `GET /api/rounds/2/reveal`:** `bb9b4adb538a896769972ca8c897963cebbaa0f0ab973b50f6baf973c3fb8547` (exact match)
- **Final on-chain `get_accounting(XLM)`:** `{"locked":"0","owed":"0","pool":"9980000000"}` (`998 XLM`)

| # | Step | Flow / Signer | Transaction Hash | What It Proves |
| --- | --- | --- | --- | --- |
| 1 | `stake` | Test player (`GD5VIRV24ABWZK346IIBHCGLLIMXJTWNUFMKEYHHL7OLGX2IJD6G7WP2`) | [`3057ef5d15868242ff289790d8aad11bb776bfd51014ef55feefa184dcb85c42`](https://stellar.expert/explorer/testnet/tx/3057ef5d15868242ff289790d8aad11bb776bfd51014ef55feefa184dcb85c42) | Staked `20000000` stroops (`2 XLM`) into Round #2 and locked full `2.0x` (`4 XLM`) reserve on-chain. |
| 2 | `commit_round` | Fastify API `POST /api/round-questions` (SEP-53 authenticated; verifier `GANZW4D3QZBWKP5DA5D3I4EYPJK2QDQ6QBMFLO6ZFVIU2TDBD7BCMRJN`) | [`0bb3896d6a810de8c7fe3a42f6cf2ed4cea76fba8c1c19ceacd76fc569395a08`](https://stellar.expert/explorer/testnet/tx/0bb3896d6a810de8c7fe3a42f6cf2ed4cea76fba8c1c19ceacd76fc569395a08) | Verified Round #2 ownership/XLM asset on-chain, committed `bb9b4adb...3fb8547` before serving 10 sanitized questions, and awaited on-chain confirmation. |
| 3 | `resolve` | Fastify API `POST /api/verify-round` (verifier `GANZW4D3QZBWKP5DA5D3I4EYPJK2QDQ6QBMFLO6ZFVIU2TDBD7BCMRJN`) | [`7846046655b115a9b53ae68bbd64d537d44a82172759cbe731bb7b14783d3619`](https://stellar.expert/explorer/testnet/tx/7846046655b115a9b53ae68bbd64d537d44a82172759cbe731bb7b14783d3619) | Scored submitted answers (`8 / 10`), settled `30000000` stroops (`3 XLM`, `1.5x`) to `owed`, released `1 XLM` unused reserve to `pool`, and unlocked `GET /api/rounds/2/reveal`. |
| 4 | `withdraw` | Test player (`GD5VIRV24ABWZK346IIBHCGLLIMXJTWNUFMKEYHHL7OLGX2IJD6G7WP2`) | [`b93a436f104c93f57845cf1eecd4672b6d9e0e524a4f73250b25ad2ff82d969c`](https://stellar.expert/explorer/testnet/tx/b93a436f104c93f57845cf1eecd4672b6d9e0e524a4f73250b25ad2ff82d969c) | Player withdrew `30000000` stroops (`3 XLM`) directly from the contract (`final owed = 0`, `pool = 998 XLM`). |
