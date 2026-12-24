param([string]$OutDir = "C:\dev\aroha\aroha-matrix\exports")

$ErrorActionPreference = "Stop"
$RepoRoot   = "C:\dev\aroha\aroha-matrix"
$LogsDir    = Join-Path $RepoRoot "logs"
$ScriptsDir = Join-Path $RepoRoot "scripts"
$Utf8NoBom  = New-Object System.Text.UTF8Encoding($false)
$Stamp      = Get-Date -Format "yyyyMMdd_HHmmss"

Set-Location $RepoRoot
New-Item -ItemType Directory -Path $OutDir -Force | Out-Null

$VerifierPy = Join-Path $ScriptsDir "verify_puna_chronos_offline.py"
Write-Host "[1/4] Verifying Puna Chronos ledger + checkpoints before export..."
$VerifyOutput = & python $VerifierPy 2>&1
if ($LASTEXITCODE -ne 0) {
    $VerifyOutput | ForEach-Object { Write-Host $_ }
    throw "Refusing to export bundle: offline Puna Chronos integrity check failed."
}
$VerifyOutput | ForEach-Object { Write-Host "  $_" }

$LedgerFile = Join-Path $LogsDir "puna_chronos_ledger.jsonl"
$CpFile     = Join-Path $LogsDir "puna_external_checkpoints.jsonl"
$EdPubFile  = Join-Path $LogsDir "puna_ed25519_public.pem"
if (-not (Test-Path $LedgerFile)) { throw "Missing $LedgerFile" }

$BundleName = "puna_chronos_bundle_$Stamp"
$StageDir   = Join-Path $OutDir $BundleName
$ZipPath    = Join-Path $OutDir ("$BundleName.zip")
New-Item -ItemType Directory -Path $StageDir -Force | Out-Null

# Copy ONLY public verification artifacts — NEVER copy *.key or *_private.pem
Copy-Item -Path $LedgerFile -Destination (Join-Path $StageDir "puna_chronos_ledger.jsonl") -Force
if (Test-Path $CpFile)    { Copy-Item -Path $CpFile    -Destination (Join-Path $StageDir "puna_external_checkpoints.jsonl") -Force }
if (Test-Path $EdPubFile) { Copy-Item -Path $EdPubFile -Destination (Join-Path $StageDir "puna_ed25519_public.pem") -Force }
Copy-Item -Path $VerifierPy -Destination (Join-Path $StageDir "verify_puna_chronos_offline.py") -Force

$LeakedSecrets = Get-ChildItem -Path $StageDir -File | Where-Object { $_.Name -match '\.key$|private\.pem$' }
if ($LeakedSecrets) {
    Remove-Item -Path $StageDir -Recurse -Force
    throw "SECURITY ABORT: Private key detected in staging bundle."
}

# Verify bundle works off-machine in --public-only mode right inside staging
& python (Join-Path $StageDir "verify_puna_chronos_offline.py") --logs-dir $StageDir --public-only
if ($LASTEXITCODE -ne 0) { throw "Public-only off-machine verification failed on staged bundle." }

$LedgerLines = @(Get-Content -Path $LedgerFile | Where-Object { $_.Trim() -ne "" })
$CpLines     = if (Test-Path $CpFile) { @(Get-Content -Path $CpFile | Where-Object { $_.Trim() -ne "" }) } else { @() }
$HeadRecord  = if ($LedgerLines.Count -gt 0) { $LedgerLines[-1] | ConvertFrom-Json } else { $null }
$HeadCp      = if ($CpLines.Count -gt 0) { $CpLines[-1] | ConvertFrom-Json } else { $null }

$ReportObj = [ordered]@{
    bundleId                   = $BundleName
    exportedAtUtc              = (Get-Date).ToUniversalTime().ToString("yyyy-MM-ddTHH:mm:ssZ")
    privateSecretsIncluded     = $false
    ed25519PublicKeyIncluded   = (Test-Path $EdPubFile)
    publicOnlyOffMachinePassed = $true
    localVerificationSummary   = ($VerifyOutput -join " ")
    recordCount                = $LedgerLines.Count
    checkpointCount            = $CpLines.Count
    headServerEntryHash        = if ($HeadRecord) { $HeadRecord.serverEntryHash } else { "0" * 64 }
    latestCheckpointId         = if ($HeadCp) { $HeadCp.checkpointId } else { $null }
    latestCheckpointAlgorithm  = if ($HeadCp) { $HeadCp.algorithm } else { $null }
    offMachineVerifyCommand    = "python verify_puna_chronos_offline.py --logs-dir . --public-only"
}
[System.IO.File]::WriteAllText((Join-Path $StageDir "verification_report.json"), ($ReportObj | ConvertTo-Json -Depth 5) + "`r`n", $Utf8NoBom)

$ManifestLines = New-Object System.Collections.Generic.List[string]
foreach ($F in (Get-ChildItem -Path $StageDir -File | Sort-Object Name)) {
    $Hash = (Get-FileHash -Path $F.FullName -Algorithm SHA256).Hash.ToLower()
    $ManifestLines.Add(("{0}  {1}" -f $Hash, $F.Name))
}
[System.IO.File]::WriteAllText((Join-Path $StageDir "MANIFEST.sha256"), ($ManifestLines -join "`n") + "`n", $Utf8NoBom)

if (Test-Path $ZipPath) { Remove-Item -Path $ZipPath -Force }
Compress-Archive -Path (Join-Path $StageDir "*") -DestinationPath $ZipPath -Force
$ZipHash = (Get-FileHash -Path $ZipPath -Algorithm SHA256).Hash.ToLower()

Write-Host "[2/4] Staged folder : $StageDir"
Write-Host "[3/4] Created ZIP   : $ZipPath"
Write-Host "[4/4] ZIP SHA-256   : $ZipHash (private keys excluded; public-only check PASS)"