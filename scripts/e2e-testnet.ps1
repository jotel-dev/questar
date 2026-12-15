<#
.SYNOPSIS
    End-to-end Stellar Testnet verification script for the deployed Questar contract.

.DESCRIPTION
    Executes the full Questar lifecycle on Stellar Testnet using the native XLM
    Stellar Asset Contract (SAC) and local Stellar CLI aliases (`sponsor`,
    `verifier`, `player1`):
      1. create_quest (short deadline, 3 max winners, 1 XLM reward per pass)
      2. submit_result by `verifier` for `player1`
      3. claim by `player1`
      4. NEGATIVE #1: double claim by `player1` (must fail: AlreadyClaimed / #13)
      5. NEGATIVE #2: submit_result signed by non-verifier `sponsor` (must fail: auth)
      6. Wait for deadline to pass on Testnet
      7. reveal verified answer key + salt matching sha256(answers || salt)
      8. reclaim uncommitted 2 XLM back to `sponsor`

    Never reads or prints secret keys. Refers to accounts only by CLI alias.
#>

param(
    [string]$ContractAlias = "questar",
    [string]$Network = "testnet",
    [string]$SponsorAlias = "sponsor",
    [string]$VerifierAlias = "verifier",
    [string]$PlayerAlias = "player1",
    [int]$DeadlineSeconds = 120,
    [long]$RewardPerPassStroops = 10000000,
    [int]$MaxWinners = 3,
    [int]$PassThreshold = 70
)

Set-StrictMode -Version Latest
$ErrorActionPreference = "Continue"

# Ensure Stellar CLI is resolvable even in terminals opened before winget install.
if (-not (Get-Command stellar -ErrorAction SilentlyContinue)) {
    $env:Path = [System.Environment]::GetEnvironmentVariable("Path", "Machine") + ";" +
                [System.Environment]::GetEnvironmentVariable("Path", "User")
}

function Invoke-Stellar {
    param(
        [string]$Label,
        [string[]]$Arguments,
        [switch]$ExpectFailure
    )

    Write-Host ""
    Write-Host "============================================================"
    Write-Host "STEP: $Label"
    Write-Host "CMD : stellar $($Arguments -join ' ')"
    Write-Host "============================================================"

    $rawOutput = & stellar @Arguments 2>&1
    $exitCode = $LASTEXITCODE

    $lines = @()
    foreach ($item in $rawOutput) {
        $text = $item.ToString()
        $lines += $text
        Write-Host $text
    }

    $joined = $lines -join "`n"
    $txHash = $null
    if ($joined -match "Signing transaction:\s*([0-9a-fA-F]{64})") {
        $txHash = $Matches[1].ToLowerInvariant()
    } elseif ($joined -match "/tx/([0-9a-fA-F]{64})") {
        $txHash = $Matches[1].ToLowerInvariant()
    }

    # Last non-empty, non-emoji/status line is typically the contract return value.
    $returnValue = $null
    for ($i = $lines.Count - 1; $i -ge 0; $i--) {
        $candidate = $lines[$i].Trim()
        if ($candidate -and
            -not $candidate.StartsWith("ℹ️") -and
            -not $candidate.StartsWith("🌎") -and
            -not $candidate.StartsWith("✅") -and
            -not $candidate.StartsWith("🔗") -and
            -not $candidate.StartsWith("📅") -and
            -not $candidate.StartsWith("❌") -and
            -not $candidate.StartsWith("error:")) {
            $returnValue = $candidate
            break
        }
    }

    if ($ExpectFailure) {
        if ($exitCode -eq 0) {
            throw "NEGATIVE TEST FAILED: '$Label' succeeded unexpectedly (exit code 0)!"
        }
        Write-Host "[PASS - EXPECTED FAILURE] Exit code: $exitCode"
    } else {
        if ($exitCode -ne 0) {
            throw "STEP FAILED: '$Label' exited with code $exitCode"
        }
        if ($txHash) {
            Write-Host "[OK] Tx Hash: $txHash"
        }
    }

    return [PSCustomObject]@{
        Label       = $Label
        ExitCode    = $exitCode
        TxHash      = $txHash
        ReturnValue = $returnValue
        Output      = $joined
    }
}

function ConvertTo-Hex {
    param([byte[]]$Bytes)
    return ([System.BitConverter]::ToString($Bytes).Replace("-", "").ToLowerInvariant())
}

Write-Host "Questar End-to-End Testnet Verification"
Write-Host "Stellar CLI: $(stellar --version | Select-Object -First 1)"

# Resolve native XLM Stellar Asset Contract (SAC) ID on Testnet.
$xlmSacId = (& stellar contract id asset --asset native --network $Network).Trim()
if ($LASTEXITCODE -ne 0 -or -not $xlmSacId) {
    throw "Failed to resolve native XLM SAC ID on $Network"
}
Write-Host "Native XLM SAC ID: $xlmSacId"

# Compute canonical answer key, salt, and sha256(answers || salt) commitment.
$answersPlain = "B,B,C,A"
$saltPlain = "questar-e2e-testnet-salt-v1"
$answersBytes = [System.Text.Encoding]::UTF8.GetBytes($answersPlain)
$saltBytes = [System.Text.Encoding]::UTF8.GetBytes($saltPlain)

$preimage = New-Object byte[] ($answersBytes.Length + $saltBytes.Length)
[System.Buffer]::BlockCopy($answersBytes, 0, $preimage, 0, $answersBytes.Length)
[System.Buffer]::BlockCopy($saltBytes, 0, $preimage, $answersBytes.Length, $saltBytes.Length)

$sha256 = [System.Security.Cryptography.SHA256]::Create()
$commitBytes = $sha256.ComputeHash($preimage)
$sha256.Dispose()

$answersHex = ConvertTo-Hex $answersBytes
$saltHex = ConvertTo-Hex $saltBytes
$answerCommitHex = ConvertTo-Hex $commitBytes

$nowUnix = [DateTimeOffset]::UtcNow.ToUnixTimeSeconds()
$deadline = $nowUnix + $DeadlineSeconds

Write-Host "Answers (UTF-8) : $answersPlain (hex: $answersHex)"
Write-Host "Salt (UTF-8)    : $saltPlain (hex: $saltHex)"
Write-Host "Answer Commit   : $answerCommitHex"
Write-Host "Now (Unix)      : $nowUnix"
Write-Host "Deadline (Unix) : $deadline (+$DeadlineSeconds s)"

$txTrail = @()

# 1. create_quest (sponsor funds reward_per_pass * max_winners = 3 XLM)
$resCreate = Invoke-Stellar -Label "1. create_quest (sponsor funds 3 XLM pool)" -Arguments @(
    "contract", "invoke",
    "--id", $ContractAlias,
    "--source-account", $SponsorAlias,
    "--network", $Network,
    "--send=yes",
    "--",
    "create_quest",
    "--sponsor", $SponsorAlias,
    "--token", $xlmSacId,
    "--reward_per_pass", $RewardPerPassStroops.ToString(),
    "--max_winners", $MaxWinners.ToString(),
    "--pass_threshold", $PassThreshold.ToString(),
    "--answer_commit", $answerCommitHex,
    "--deadline", $deadline.ToString(),
    "--verifier", $VerifierAlias
)
$questId = $resCreate.ReturnValue.Trim('"')
if (-not ($questId -match "^\d+$")) {
    throw "Could not parse numeric quest_id from create_quest output: '$questId'"
}
Write-Host "Created Quest ID: $questId"
$txTrail += [PSCustomObject]@{ Step = "create_quest"; TxHash = $resCreate.TxHash; Detail = "Quest #$questId created & funded with 3 XLM (3 max winners, 1 XLM/pass)" }

# 2. submit_result by verifier for player1 (passing score = 90 >= 70)
$resSubmit = Invoke-Stellar -Label "2. submit_result (verifier posts passing score 90 for player1)" -Arguments @(
    "contract", "invoke",
    "--id", $ContractAlias,
    "--source-account", $VerifierAlias,
    "--network", $Network,
    "--send=yes",
    "--",
    "submit_result",
    "--quest_id", $questId,
    "--player", $PlayerAlias,
    "--score", "90"
)
$txTrail += [PSCustomObject]@{ Step = "submit_result"; TxHash = $resSubmit.TxHash; Detail = "Verifier recorded passing score (90) for player1, reserving 1 XLM slot" }

# 3. claim by player1 (receives 1 XLM)
$resClaim = Invoke-Stellar -Label "3. claim (player1 claims 1 XLM reward)" -Arguments @(
    "contract", "invoke",
    "--id", $ContractAlias,
    "--source-account", $PlayerAlias,
    "--network", $Network,
    "--send=yes",
    "--",
    "claim",
    "--quest_id", $questId,
    "--player", $PlayerAlias
)
$txTrail += [PSCustomObject]@{ Step = "claim"; TxHash = $resClaim.TxHash; Detail = "player1 claimed 1 XLM payout ($($resClaim.ReturnValue) stroops)" }

# 4. NEGATIVE #1: double claim by player1 (must fail with AlreadyClaimed / Error #13)
$resDoubleClaim = Invoke-Stellar -Label "4. NEGATIVE #1: double claim by player1 (must fail: AlreadyClaimed)" -ExpectFailure -Arguments @(
    "contract", "invoke",
    "--id", $ContractAlias,
    "--source-account", $PlayerAlias,
    "--network", $Network,
    "--send=yes",
    "--",
    "claim",
    "--quest_id", $questId,
    "--player", $PlayerAlias
)

# 5. NEGATIVE #2: submit_result signed by non-verifier `sponsor` (must fail: auth error)
$resNonVerifier = Invoke-Stellar -Label "5. NEGATIVE #2: submit_result by non-verifier sponsor (must fail: auth)" -ExpectFailure -Arguments @(
    "contract", "invoke",
    "--id", $ContractAlias,
    "--source-account", $SponsorAlias,
    "--network", $Network,
    "--send=yes",
    "--",
    "submit_result",
    "--quest_id", $questId,
    "--player", $SponsorAlias,
    "--score", "100"
)

# 6. Wait for Testnet ledger timestamp to pass the quest deadline (+15s buffer for ledger close)
$targetUnix = $deadline + 15
Write-Host ""
Write-Host "Waiting for quest deadline ($deadline) + 15s ledger buffer (target Unix: $targetUnix)..."
while ([DateTimeOffset]::UtcNow.ToUnixTimeSeconds() -lt $targetUnix) {
    $remaining = $targetUnix - [DateTimeOffset]::UtcNow.ToUnixTimeSeconds()
    Write-Host "  ... $remaining seconds remaining"
    Start-Sleep -Seconds 10
}
Write-Host "Deadline passed. Proceeding with reveal and reclaim."

# 7. reveal (answers + salt matching sha256(answers || salt) == answer_commit)
$resReveal = Invoke-Stellar -Label "7. reveal (verify sha256(answers || salt) == answer_commit after deadline)" -Arguments @(
    "contract", "invoke",
    "--id", $ContractAlias,
    "--source-account", $SponsorAlias,
    "--network", $Network,
    "--send=yes",
    "--",
    "reveal",
    "--quest_id", $questId,
    "--answers", $answersHex,
    "--salt", $saltHex
)
$txTrail += [PSCustomObject]@{ Step = "reveal"; TxHash = $resReveal.TxHash; Detail = "Answer key '$answersPlain' verified against SHA-256 commitment and stored on-chain" }

# 8. reclaim by sponsor (recovers remaining 2 XLM from uncommitted slots)
$resReclaim = Invoke-Stellar -Label "8. reclaim (sponsor recovers uncommitted 2 XLM after deadline)" -Arguments @(
    "contract", "invoke",
    "--id", $ContractAlias,
    "--source-account", $SponsorAlias,
    "--network", $Network,
    "--send=yes",
    "--",
    "reclaim",
    "--quest_id", $questId
)
$txTrail += [PSCustomObject]@{ Step = "reclaim"; TxHash = $resReclaim.TxHash; Detail = "Sponsor reclaimed uncommitted 2 XLM ($($resReclaim.ReturnValue) stroops)" }

# Verify final on-chain state (read-only simulation)
$resQuestState = Invoke-Stellar -Label "9. get_quest (verify final on-chain state)" -Arguments @(
    "contract", "invoke",
    "--id", $ContractAlias,
    "--source-account", $SponsorAlias,
    "--network", $Network,
    "--send=no",
    "--",
    "get_quest",
    "--quest_id", $questId
)

Write-Host ""
Write-Host "============================================================"
Write-Host "E2E TESTNET SUMMARY (Quest #$questId)"
Write-Host "============================================================"
$txTrail | Format-Table -AutoSize
Write-Host "Negative #1 (double claim) exit=$($resDoubleClaim.ExitCode)"
Write-Host "Negative #2 (non-verifier submit_result) exit=$($resNonVerifier.ExitCode)"
Write-Host "Final get_quest: $($resQuestState.ReturnValue)"
