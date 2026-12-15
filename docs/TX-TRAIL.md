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
   - Proves `quest.verifier.require_auth()` forces authorization from `verifier` and rejects calls signed only by a non-verifier (`sponsor`).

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
