param(
    [string]$BaseUrl = "",
    [string]$ApiUrl  = "http://127.0.0.1:8000",
    [int]$ExpectedMinPassed = 23
)

$ErrorActionPreference = "Stop"
$RepoRoot  = "C:\dev\aroha\aroha-matrix"
$LogsDir   = Join-Path $RepoRoot "logs"
$Utf8NoBom = New-Object System.Text.UTF8Encoding($false)
$Stamp     = Get-Date -Format "yyyyMMdd_HHmmss"

Set-Location $RepoRoot
New-Item -ItemType Directory -Path $LogsDir -Force | Out-Null

if (-not $BaseUrl) {
    foreach ($Port in @(8080, 3013, 3000, 5173)) {
        try {
            $Resp = Invoke-WebRequest -Uri ("http://127.0.0.1:{0}/chladni_live.html" -f $Port) -UseBasicParsing -TimeoutSec 2
            if ($Resp.StatusCode -eq 200) { $BaseUrl = "http://127.0.0.1:$Port"; break }
        } catch {}
    }
    if (-not $BaseUrl) { throw "Could not detect live UI server serving /chladni_live.html" }
}

$env:AROHA_BASE_URL = $BaseUrl
$env:AROHA_API_URL  = $ApiUrl

$LogFile = Join-Path $LogsDir ("playwright_full_{0}.log" -f $Stamp)
$PrevEap = $ErrorActionPreference
$ErrorActionPreference = "Continue"
$RawOutput = & npx playwright test --workers=1 --reporter=list 2>&1
$ExitCode = $LASTEXITCODE
$ErrorActionPreference = $PrevEap

$TextLines = $RawOutput | ForEach-Object { $_.ToString() }
$TextLines | ForEach-Object { Write-Host $_ }
[System.IO.File]::WriteAllText($LogFile, ($TextLines -join "`r`n") + "`r`n", $Utf8NoBom)

$PassedCount = 0; $FailedCount = 0
$FailedSpecs = New-Object System.Collections.Generic.List[string]
foreach ($Line in $TextLines) {
    if ($Line -match '(\d+)\s+passed') { $PassedCount = [int]$Matches[1] }
    if ($Line -match '(\d+)\s+failed') { $FailedCount = [int]$Matches[1] }
    if ($Line -match '^\s*(?:\d+\)|✘|×)\s+(?:\[[^\]]+\]\s+›\s+)?([^\s:]+\.spec\.(?:m?js|ts))') {
        $Spec = ($Matches[1] -replace '\\', '/')
        if (-not $FailedSpecs.Contains($Spec)) { $FailedSpecs.Add($Spec) }
    }
}

Write-Host ("`nRegression Summary: Exit={0} | Passed={1} (floor {2}) | Failed={3} | Log={4}" -f $ExitCode, $PassedCount, $ExpectedMinPassed, $FailedCount, $LogFile)
if ($FailedSpecs.Count -gt 0) {
    Write-Host ("Re-run failed specs: npx playwright test {0}" -f ($FailedSpecs -join " "))
}
exit $ExitCode