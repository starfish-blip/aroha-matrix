#Requires -Version 5.1
Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'

$RepoRoot = 'C:\dev\aroha\aroha-matrix'
$LocalTsc = Join-Path $RepoRoot 'node_modules\.bin\tsc.cmd'
$VerifyScript = Join-Path $RepoRoot 'scripts\Verify-ArohaV35Chain.ps1'
$LogDir = Join-Path $RepoRoot 'logs'
$Utf8NoBom = [System.Text.UTF8Encoding]::new($false)

if (-not (Test-Path -LiteralPath $RepoRoot)) {
    throw "Repository root not found: $RepoRoot"
}
if (-not (Test-Path -LiteralPath $VerifyScript)) {
    throw "Verification script not found: $VerifyScript"
}

Set-Location -LiteralPath $RepoRoot

$tscCmd = ''
if (Test-Path -LiteralPath $LocalTsc) {
    $tscCmd = $LocalTsc
} else {
    $globalTsc = Get-Command tsc -ErrorAction SilentlyContinue
    if ($null -ne $globalTsc) {
        $tscCmd = $globalTsc.Source
    }
}

if ([string]::IsNullOrWhiteSpace($tscCmd)) {
    throw "Missing TypeScript compiler: $LocalTsc not found and 'tsc' is not on PATH. Install project dependencies (npm install) in $RepoRoot first."
}

[System.IO.Directory]::CreateDirectory($LogDir) | Out-Null
$Timestamp = Get-Date -Format 'yyyyMMdd_HHmmss'
$LogFile = Join-Path $LogDir "tsc_verify_chain_$Timestamp.log"
$lines = [System.Collections.Generic.List[string]]::new()
$lines.Add("Timestamp: $(Get-Date -Format 'yyyy-MM-ddTHH:mm:ssK')")
$lines.Add("Repository: $RepoRoot")
$lines.Add("TSC Executable: $tscCmd")

$tscExit = 0
$verifyExit = -1

try {
    Write-Host "=== Running TypeScript Check ($tscCmd --noEmit) ===" -ForegroundColor Cyan
    $lines.Add('=== TSC --NOEMIT OUTPUT ===')
    $tscOutput = @(& $tscCmd --noEmit 2>&1 | ForEach-Object { "$_" })
    $tscExit = $LASTEXITCODE
    foreach ($entry in $tscOutput) {
        Write-Output $entry
        $lines.Add($entry)
    }
    $lines.Add("TSC Exit Code: $tscExit")

    if ($tscExit -eq 0) {
        Write-Host '=== Running Verify-ArohaV35Chain.ps1 ===' -ForegroundColor Cyan
        $lines.Add('=== VERIFY-AROHAV35CHAIN OUTPUT ===')
        $verifyOutput = @(& $VerifyScript -TscCommand $tscCmd 2>&1 | ForEach-Object { "$_" })
        $verifyExit = $LASTEXITCODE
        foreach ($entry in $verifyOutput) {
            Write-Output $entry
            $lines.Add($entry)
        }
        $lines.Add("Verify Script Exit Code: $verifyExit")
    } else {
        $lines.Add('Verify Script Skipped: tsc --noEmit failed')
    }
} catch {
    $lines.Add('=== ERROR ===')
    $lines.Add($_.Exception.Message)
    throw
} finally {
    $logBody = ($lines -join "`r`n") + "`r`n"
    [System.IO.File]::WriteAllText($LogFile, $logBody, $Utf8NoBom)
    $logBytes = [System.IO.File]::ReadAllBytes($LogFile)
    if ($logBytes.Length -ge 3 -and $logBytes[0] -eq 0xEF -and $logBytes[1] -eq 0xBB -and $logBytes[2] -eq 0xBF) {
        throw "Unexpected UTF-8 BOM detected on log file: $LogFile"
    }
    Write-Host "Saved UTF-8 (no BOM) log to: $LogFile" -ForegroundColor Green
}

if ($tscExit -ne 0) {
    throw "tsc --noEmit failed with exit code $tscExit (see $LogFile)"
}
if ($verifyExit -ne 0) {
    throw "Verify-ArohaV35Chain.ps1 failed with exit code $verifyExit (see $LogFile)"
}

Write-Host 'Both tsc --noEmit and Verify-ArohaV35Chain.ps1 passed (exit code 0).' -ForegroundColor Green