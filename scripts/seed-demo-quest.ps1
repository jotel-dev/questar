<#
.SYNOPSIS
    Creates a live 14-day Stellar Testnet demo quest from archive/verifier/data/demo-quest.seed.json.

.DESCRIPTION
    Seeds the 10-question Stellar Protocol 30 demo quest on the deployed Questar
    contract (`questar`), funded by the local `sponsor` CLI identity with:
      - Reward per pass : 1 XLM (10,000,000 stroops)
      - Max winners     : 20 (20 XLM total prize pool)
      - Deadline        : ~14 days from now
      - Verifier        : local `verifier` CLI alias (public key)

    Salt generation happens at runtime and is persisted ONLY in the verifier's
    gitignored SQLite database (either locally or on a deployed verifier when
    `-VerifierUrl` is provided). Never prints, reads, or commits secret keys.
#>

param(
    [string]$ContractAlias = "questar",
    [string]$Network = "testnet",
    [string]$SponsorAlias = "sponsor",
    [string]$VerifierAlias = "verifier",
    [string]$DbPath = "archive\verifier\data\questar-verifier.db",
    [string]$VerifierUrl = "",
    [int]$DeadlineDays = 14,
    [long]$RewardPerPassStroops = 10000000,
    [int]$MaxWinners = 20
)

Set-StrictMode -Version Latest
$ErrorActionPreference = "Continue"

# Ensure Stellar CLI is resolvable even in terminals opened before winget install.
if (-not (Get-Command stellar -ErrorAction SilentlyContinue)) {
    $env:Path = [System.Environment]::GetEnvironmentVariable("Path", "Machine") + ";" +
                [System.Environment]::GetEnvironmentVariable("Path", "User")
}

$repoRoot = (Resolve-Path (Join-Path $PSScriptRoot "..")).Path

Write-Host "Questar — Seed 14-Day Live Demo Quest (Testnet)"
Write-Host "Stellar CLI: $(stellar --version | Select-Object -First 1)"

# 1. Resolve native XLM SAC ID on Testnet.
$xlmSacId = (& stellar contract id asset --asset native --network $Network).Trim()
if ($LASTEXITCODE -ne 0 -or -not $xlmSacId) {
    throw "Failed to resolve native XLM SAC ID on $Network"
}
Write-Host "Native XLM SAC ID: $xlmSacId"

# 2. Seed draft (10 questions + runtime-generated salt) in verifier SQLite (never printing salt).
$draftId = $null
$answerCommitHex = $null
$passThreshold = $null
$questTitle = $null

if ($VerifierUrl -and $VerifierUrl.Trim().Length -gt 0) {
    $cleanUrl = $VerifierUrl.Trim().TrimEnd("/")
    Write-Host "Requesting server-side seed draft from $cleanUrl/api/quests/seed-demo ..."
    $seedResp = Invoke-RestMethod -Method Post -Uri "$cleanUrl/api/quests/seed-demo" -ContentType "application/json" -Body "{}"
    $draftId = $seedResp.draftId
    $answerCommitHex = $seedResp.answerCommitHex
    $passThreshold = [int]$seedResp.passThreshold
    $questTitle = $seedResp.title
} else {
    $resolvedDb = if ([System.IO.Path]::IsPathRooted($DbPath)) { $DbPath } else { Join-Path $repoRoot $DbPath }
    $seedScript = @"
import { randomBytes } from 'node:crypto';
import { pathToFileURL } from 'node:url';
import { resolve } from 'node:path';
const root = process.env.QUESTAR_ROOT;
const dbUrl = process.env.TURSO_DATABASE_URL || ('file:' + process.env.QUESTAR_DB_PATH);
const authToken = process.env.TURSO_AUTH_TOKEN || undefined;
const { LibsqlVerifierStore } = await import(pathToFileURL(resolve(root, 'archive/verifier/dist/db.js')).href);
const { seedDemoQuest } = await import(pathToFileURL(resolve(root, 'archive/verifier/dist/seed.js')).href);
const store = new LibsqlVerifierStore({ url: dbUrl, authToken });
try {
  const draftId = 'draft_' + randomBytes(8).toString('hex');
  const info = await seedDemoQuest(store, draftId);
  console.log(JSON.stringify({
    draftId: info.questId,
    title: info.title,
    passThreshold: info.passThreshold,
    questionCount: info.questionCount,
    answerCommitHex: info.answerCommitHex
  }));
} finally {
  store.close();
}
"@
    $env:QUESTAR_ROOT = $repoRoot
    $env:QUESTAR_DB_PATH = $resolvedDb
    $nodeOut = & node --input-type=module -e $seedScript
    if ($LASTEXITCODE -ne 0) {
        throw "Failed to seed draft in local SQLite DB (ensure 'cd archive/verifier; npm run build' has been run)."
    }
    $seedInfo = $nodeOut | ConvertFrom-Json
    $draftId = $seedInfo.draftId
    $answerCommitHex = $seedInfo.answerCommitHex
    $passThreshold = [int]$seedInfo.passThreshold
    $questTitle = $seedInfo.title
}

$nowUnix = [DateTimeOffset]::UtcNow.ToUnixTimeSeconds()
$deadline = $nowUnix + ($DeadlineDays * 86400)
$totalXlm = ($RewardPerPassStroops * $MaxWinners) / 10000000.0

Write-Host "Title           : $questTitle"
Write-Host "Draft ID        : $draftId"
Write-Host "Answer Commit   : $answerCommitHex"
Write-Host "Pass Threshold  : $passThreshold%"
Write-Host "Reward / Winner : $RewardPerPassStroops stroops (1 XLM)"
Write-Host "Max Winners     : $MaxWinners (Total Pool: $totalXlm XLM)"
Write-Host "Deadline (Unix) : $deadline (+$DeadlineDays days)"

# 3. Create and fund the quest on-chain via `sponsor` CLI alias.
Write-Host ""
Write-Host "Submitting create_quest on Stellar Testnet as '$SponsorAlias'..."
$rawOutput = & stellar contract invoke `
    --id $ContractAlias `
    --source-account $SponsorAlias `
    --network $Network `
    --send=yes `
    -- `
    create_quest `
    --sponsor $SponsorAlias `
    --token $xlmSacId `
    --reward_per_pass $RewardPerPassStroops.ToString() `
    --max_winners $MaxWinners.ToString() `
    --pass_threshold $passThreshold.ToString() `
    --answer_commit $answerCommitHex `
    --deadline $deadline.ToString() `
    --verifier $VerifierAlias 2>&1

$exitCode = $LASTEXITCODE
$lines = @()
foreach ($item in $rawOutput) {
    $text = $item.ToString()
    $lines += $text
    Write-Host $text
}
if ($exitCode -ne 0) {
    throw "create_quest failed with exit code $exitCode"
}

$joined = $lines -join "`n"
$txHash = $null
if ($joined -match "Signing transaction:\s*([0-9a-fA-F]{64})") {
    $txHash = $Matches[1].ToLowerInvariant()
} elseif ($joined -match "/tx/([0-9a-fA-F]{64})") {
    $txHash = $Matches[1].ToLowerInvariant()
}

$questId = $null
for ($i = $lines.Count - 1; $i -ge 0; $i--) {
    $candidate = $lines[$i].Trim().Trim('"')
    if ($candidate -match "^\d+$") {
        $questId = $candidate
        break
    }
}
if (-not $questId) {
    throw "Could not parse on-chain quest_id from create_quest output."
}

# 4. Bind the runtime-salted draft in SQLite to the confirmed on-chain quest_id.
if ($VerifierUrl -and $VerifierUrl.Trim().Length -gt 0) {
    $cleanUrl = $VerifierUrl.Trim().TrimEnd("/")
    $bindBody = @{ questId = $questId } | ConvertTo-Json -Compress
    $null = Invoke-RestMethod -Method Post -Uri "$cleanUrl/api/quests/$draftId/bind" -ContentType "application/json" -Body $bindBody
    Write-Host "Bound remote verifier draft $draftId -> Quest #$questId"
} else {
    $resolvedDb = if ([System.IO.Path]::IsPathRooted($DbPath)) { $DbPath } else { Join-Path $repoRoot $DbPath }
    $bindScript = @"
import { pathToFileURL } from 'node:url';
import { resolve } from 'node:path';
const root = process.env.QUESTAR_ROOT;
const dbUrl = process.env.TURSO_DATABASE_URL || ('file:' + process.env.QUESTAR_DB_PATH);
const authToken = process.env.TURSO_AUTH_TOKEN || undefined;
const draftId = process.env.QUESTAR_DRAFT_ID;
const questId = process.env.QUESTAR_QUEST_ID;
const { LibsqlVerifierStore } = await import(pathToFileURL(resolve(root, 'archive/verifier/dist/db.js')).href);
const store = new LibsqlVerifierStore({ url: dbUrl, authToken });
try {
  const bound = await store.bindDraftQuest(draftId, questId);
  if (!bound) throw new Error('Draft not found: ' + draftId);
} finally {
  store.close();
}
"@
    $env:QUESTAR_ROOT = $repoRoot
    $env:QUESTAR_DB_PATH = $resolvedDb
    $env:QUESTAR_DRAFT_ID = $draftId
    $env:QUESTAR_QUEST_ID = $questId
    & node --input-type=module -e $bindScript
    if ($LASTEXITCODE -ne 0) {
        throw "Failed to bind draft $draftId to Quest #$questId in local SQLite DB."
    }
    Write-Host "Bound local SQLite draft $draftId -> Quest #$questId"
}

Write-Host ""
Write-Host "============================================================"
Write-Host "LIVE DEMO QUEST CREATED"
Write-Host "============================================================"
Write-Host "Quest ID      : $questId"
Write-Host "Tx Hash       : $txHash"
Write-Host "Explorer      : https://stellar.expert/explorer/testnet/tx/$txHash"
Write-Host "Answer Commit : $answerCommitHex"
Write-Host "Deadline Unix : $deadline (+$DeadlineDays days)"
Write-Host "Pool          : $MaxWinners winners x 1 XLM = $totalXlm XLM"
