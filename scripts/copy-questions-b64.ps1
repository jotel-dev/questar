<#
.SYNOPSIS
  Encodes the gitignored private question bank (apps/api/data/questions.json) to Base64
  and copies it directly to the Windows clipboard for pasting into Render's
  QUESTIONS_JSON_BASE64 environment variable, without printing any question data or Base64 text.
#>
param(
  [string]$Path = ""
)

$ErrorActionPreference = "Stop"

$repoRoot = Split-Path -Parent $PSScriptRoot
if ([string]::IsNullOrWhiteSpace($Path)) {
  $Path = Join-Path $repoRoot "apps\api\data\questions.json"
}

if (-not (Test-Path -LiteralPath $Path -PathType Leaf)) {
  Write-Error "Question bank file not found: $Path"
  exit 1
}

# Read raw UTF-8 bytes and validate JSON structure in memory without printing contents.
$bytes = [System.IO.File]::ReadAllBytes($Path)
$utf8Text = [System.Text.Encoding]::UTF8.GetString($bytes)

try {
  $parsed = $utf8Text | ConvertFrom-Json
} catch {
  Write-Error "File is not valid JSON: $Path"
  exit 1
}

if (-not $parsed.questions -or $parsed.questions.Count -lt 40) {
  Write-Error "Expected a 'questions' array with at least 40 entries in $Path"
  exit 1
}

$b64 = [System.Convert]::ToBase64String($bytes)
Set-Clipboard -Value $b64

Write-Host "Copied QUESTIONS_JSON_BASE64 to clipboard ($($parsed.questions.Count) questions, $($b64.Length) base64 chars). Nothing was printed."
