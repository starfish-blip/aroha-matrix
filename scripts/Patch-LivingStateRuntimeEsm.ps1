param(
  [switch]$Apply,
  [string]$TargetFile = ""
)

$ErrorActionPreference = "Stop"
$repoRoot = "C:\dev\aroha\aroha-matrix"
Set-Location $repoRoot

if (-not $TargetFile) {
  $found = Get-ChildItem -Path .\public, .\src -Recurse -Filter "LivingStateRuntime.js" -ErrorAction SilentlyContinue |
    Where-Object { $_.FullName -notmatch "\\node_modules\\|\\archive\\" } |
    Select-Object -First 1
  if (-not $found) {
    throw "LivingStateRuntime.js not found under public\ or src\. Pass -TargetFile explicitly."
  }
  $TargetFile = $found.FullName
}

if (-not (Test-Path $TargetFile)) {
  throw "Target file does not exist: $TargetFile"
}

$content = [System.IO.File]::ReadAllText($TargetFile)
$symbolName = "LivingStateRuntime"
if ($content -match "(?m)^\s*(?:export\s+(?:default\s+)?)?class\s+([A-Za-z_]\w*)") {
  $symbolName = $Matches[1]
} elseif ($content -match "(?m)^\s*(?:export\s+(?:default\s+)?)?(?:const|let|var|function)\s+(LivingStateRuntime)\b") {
  $symbolName = $Matches[1]
}

$hasNamed = $content -match ("(?m)^\s*export\s+(?:class|function|const|let|var)\s+" + [regex]::Escape($symbolName) + "\b") -or
            $content -match ("(?m)^\s*export\s*\{[^}]*\b" + [regex]::Escape($symbolName) + "\b[^}]*\}")
$hasDefault = $content -match "(?m)^\s*export\s+default\b"
$hasCjs = $content -match "(?m)^\s*module\.exports\s*=|^\s*exports\."

Write-Host "File       : $TargetFile" -ForegroundColor Cyan
Write-Host "Symbol     : $symbolName"
Write-Host "Named ESM  : $hasNamed"
Write-Host "Default ESM: $hasDefault"
Write-Host "CommonJS   : $hasCjs"

if ($hasNamed -and $hasDefault -and -not $hasCjs) {
  Write-Host "ALREADY_CLEAN: Both named and default ESM exports exist and no CommonJS exports detected." -ForegroundColor Green
  exit 0
}

$updated = $content
if ($hasCjs) {
  $updated = [regex]::Replace($updated, "(?m)^\s*if\s*\(\s*typeof\s+module\b[^\r\n]*\r?\n?", "")
  $updated = [regex]::Replace($updated, "(?m)^\s*module\.exports\s*=\s*[^\r\n;]+;?\s*\r?\n?", "")
  $updated = [regex]::Replace($updated, "(?m)^\s*exports\.[A-Za-z_]\w*\s*=\s*[^\r\n;]+;?\s*\r?\n?", "")
}

$appendLines = @()
if (-not $hasNamed) {
  $appendLines += "export { $symbolName };"
}
if (-not $hasDefault) {
  $appendLines += "export default $symbolName;"
}

if ($appendLines.Count -gt 0) {
  $updated = $updated.TrimEnd() + "`n`n" + ($appendLines -join "`n") + "`n"
}

if (-not $Apply) {
  Write-Host "`n[DRY RUN] Proposed tail lines:" -ForegroundColor Yellow
  ($updated -split "`n") | Select-Object -Last 12 | ForEach-Object { Write-Host $_ }
  Write-Host "`nRe-run with -Apply to back up to archive\backups\ and write changes." -ForegroundColor Yellow
  exit 0
}

New-Item -ItemType Directory -Path .\archive\backups -Force | Out-Null
$ts = Get-Date -Format "yyyyMMdd-HHmmss"
$backupPath = Join-Path $repoRoot "archive\backups\LivingStateRuntime.js.$ts.bak"
Copy-Item -Path $TargetFile -Destination $backupPath -Force

$utf8NoBom = New-Object System.Text.UTF8Encoding($false)
[System.IO.File]::WriteAllText($TargetFile, $updated, $utf8NoBom)

Write-Host "Backup saved : $backupPath" -ForegroundColor Green
Write-Host "Patched file : $TargetFile" -ForegroundColor Green