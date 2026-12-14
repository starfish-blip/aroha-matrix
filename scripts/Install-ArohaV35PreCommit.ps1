[CmdletBinding()]
param(
  [switch]$RunNow,
  [switch]$ForceRun,
  [switch]$Remove
)

Set-StrictMode -Version Latest
$ErrorActionPreference = "Stop"

$repoRoot = Split-Path -Parent $PSScriptRoot
if (-not (Test-Path -LiteralPath (Join-Path $repoRoot ".git"))) {
  $repoRoot = "C:\dev\aroha\aroha-matrix"
}

$gitDir = Join-Path $repoRoot ".git"
$hooksDir = Join-Path $gitDir "hooks"
$hookPath = Join-Path $hooksDir "pre-commit"
$verifyScriptPath = Join-Path $repoRoot "scripts\Verify-ArohaV35Chain.ps1"

if (-not (Test-Path -LiteralPath $gitDir)) {
  throw "Git repository not found at $repoRoot"
}

if (-not (Test-Path -LiteralPath $verifyScriptPath)) {
  throw "Verification script not found at $verifyScriptPath"
}

New-Item -ItemType Directory -Force -Path $hooksDir | Out-Null

$startMarker = "# >>> AROHA-V35-PRECOMMIT-START >>>"
$endMarker = "# <<< AROHA-V35-PRECOMMIT-END <<<"

$managedBlock = @"
$startMarker
staged_paths=`$(git diff --cached --name-only --diff-filter=ACMR)
if [ -z "`$staged_paths" ]; then
  exit 0
fi

matches_v35=0
while IFS= read -r path; do
  case "`$path" in
    src/verification/*|src/accountability/*|scripts/Verify-ArohaV35Chain.ps1)
      matches_v35=1
      break
      ;;
  esac
done <<EOF
`$staged_paths
EOF

if [ "`$matches_v35" -eq 1 ] || [ "`${AROHA_V35_FORCE_CHECK:-0}" = "1" ]; then
  if command -v pwsh >/dev/null 2>&1; then
    pwsh -NoProfile -ExecutionPolicy Bypass -File "scripts/Verify-ArohaV35Chain.ps1" || exit `$?
  elif command -v powershell.exe >/dev/null 2>&1; then
    powershell.exe -NoProfile -ExecutionPolicy Bypass -File "scripts/Verify-ArohaV35Chain.ps1" || exit `$?
  else
    echo "Neither pwsh nor powershell.exe found in PATH for AROHA v35 pre-commit check." >&2
    exit 1
  fi
fi
$endMarker
"@

$utf8NoBom = New-Object System.Text.UTF8Encoding($false)

if ($Remove) {
  if (Test-Path -LiteralPath $hookPath) {
    $existing = [System.IO.File]::ReadAllText($hookPath, [System.Text.Encoding]::UTF8)
    $pattern = "(?s)" + [regex]::Escape($startMarker) + ".*?" + [regex]::Escape($endMarker) + "\r?\n?"
    $updated = [regex]::Replace($existing, $pattern, "")
    if ($updated.Trim().Length -eq 0) {
      Remove-Item -LiteralPath $hookPath -Force
      Write-Host "Removed pre-commit hook file: $hookPath" -ForegroundColor Yellow
    } else {
      [System.IO.File]::WriteAllText($hookPath, $updated, $utf8NoBom)
      Write-Host "Removed AROHA v35 block from existing pre-commit hook: $hookPath" -ForegroundColor Yellow
    }
  } else {
    Write-Host "No pre-commit hook found at $hookPath" -ForegroundColor Gray
  }
  return
}

if (Test-Path -LiteralPath $hookPath) {
  $current = [System.IO.File]::ReadAllText($hookPath, [System.Text.Encoding]::UTF8)
  $pattern = "(?s)" + [regex]::Escape($startMarker) + ".*?" + [regex]::Escape($endMarker)
  if ([regex]::IsMatch($current, $pattern)) {
    $nextContent = [regex]::Replace($current, $pattern, $managedBlock.Trim())
  } else {
    $separator = if ($current.EndsWith("`n")) { "" } else { "`n" }
    $nextContent = $current + $separator + "`n" + $managedBlock + "`n"
  }
} else {
  $nextContent = "#!/usr/bin/env sh`nset -e`n`n" + $managedBlock + "`n"
}

[System.IO.File]::WriteAllText($hookPath, $nextContent, $utf8NoBom)
Write-Host "Installed/updated AROHA v35 pre-commit hook at: $hookPath" -ForegroundColor Green

if ($RunNow -or $ForceRun) {
  Write-Host "Running scripts\Verify-ArohaV35Chain.ps1 now..." -ForegroundColor Cyan
  & $verifyScriptPath
  if ($LASTEXITCODE -ne 0) {
    throw "Verify-ArohaV35Chain.ps1 failed with exit code $LASTEXITCODE."
  }
}