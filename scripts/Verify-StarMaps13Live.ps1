param(
    [string]$Domain = "starmaps13.com",
    [int]$PollAttempts = 6,
    [int]$PollDelaySec = 10,
    [switch]$SkipPlaywright
)

$ErrorActionPreference = "Continue"
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
Set-Location C:\dev\aroha\aroha-matrix

$BaseUrl = "https://$Domain"
Write-Host ("=== Polling Vercel Deployment Headers on {0} ===" -f $BaseUrl)

$Routes = @(
    "/",
    "/chladni_live.html?chronos=1",
    "/relational_explorer.html"
)

$PrevEtag = $null
for ($Attempt = 1; $Attempt -le $PollAttempts; $Attempt++) {
    $Results = New-Object System.Collections.Generic.List[object]
    $All200 = $true

    foreach ($Path in $Routes) {
        $Url = "$BaseUrl$Path"
        $Sw = [System.Diagnostics.Stopwatch]::StartNew()
        try {
            $Resp = Invoke-WebRequest -Uri $Url -UseBasicParsing -TimeoutSec 8 -ErrorAction Stop
            $Sw.Stop()
            $Results.Add([PSCustomObject]@{
                Attempt     = $Attempt
                Path        = $Path
                Status      = [int]$Resp.StatusCode
                Ms          = $Sw.ElapsedMilliseconds
                VercelCache = $Resp.Headers["x-vercel-cache"]
                VercelId    = $Resp.Headers["x-vercel-id"]
                ETag        = $Resp.Headers["ETag"]
            })
        } catch {
            $Sw.Stop()
            $All200 = $false
            $Code = if ($_.Exception.Response -and $_.Exception.Response.StatusCode) { [int]$_.Exception.Response.StatusCode } else { 0 }
            $Results.Add([PSCustomObject]@{
                Attempt     = $Attempt
                Path        = $Path
                Status      = $Code
                Ms          = $Sw.ElapsedMilliseconds
                VercelCache = ""
                VercelId    = ""
                ETag        = $_.Exception.Message.Split("`n")[0]
            })
        }
    }

    $Results | Format-Table -AutoSize
    $RootEtag = ($Results | Where-Object { $_.Path -eq "/" } | Select-Object -First 1).ETag
    if ($PrevEtag -and $RootEtag -and ($RootEtag -ne $PrevEtag)) {
        Write-Host "[INFO] Detected fresh Vercel ETag transition on / -> deployment updated."
    }
    $PrevEtag = $RootEtag

    if ($All200) {
        Write-Host "[PASS] All 3 live HTTPS routes returned HTTP 200."
        break
    }
    if ($Attempt -lt $PollAttempts) {
        Write-Host ("Waiting {0}s for Vercel rebuild ({1}/{2})..." -f $PollDelaySec, $Attempt, $PollAttempts)
        Start-Sleep -Seconds $PollDelaySec
    } else {
        Write-Warning "Not all routes returned HTTP 200 after $PollAttempts polls. If /chladni_live.html returned 404, verify vercel.json publishes public/ routes on $Domain."
    }
}

if (-not $SkipPlaywright) {
    Write-Host "`n=== Running Live Chromium Smoke Test Against $BaseUrl ==="
    $env:STARMAPS_LIVE_URL = $BaseUrl
    npx playwright test tests/starmaps13_live_smoke.spec.mjs --reporter=list
    exit $LASTEXITCODE
}