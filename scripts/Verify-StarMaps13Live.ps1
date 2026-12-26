param(
    [string]$TargetOrigin = "https://starmaps13.com",
    [int]$PollAttempts = 3,
    [int]$PollDelaySec = 6,
    [switch]$SkipPlaywright
)

$ErrorActionPreference = "Continue"
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
Set-Location C:\dev\aroha\aroha-matrix

$BaseUrl = $TargetOrigin.TrimEnd('/')
$Routes = @(
    "/",
    "/checkin.html",
    "/piano-cascade.html",
    "/chladni_live.html?chronos=1",
    "/relational_explorer.html"
)

Write-Host ("=== Polling Deployment Headers on {0} ===" -f $BaseUrl)
for ($Attempt = 1; $Attempt -le $PollAttempts; $Attempt++) {
    $Rows = New-Object System.Collections.Generic.List[object]
    $All200 = $true

    foreach ($Path in $Routes) {
        $Sw = [System.Diagnostics.Stopwatch]::StartNew()
        try {
            $Resp = Invoke-WebRequest -Uri "$BaseUrl$Path" -UseBasicParsing -TimeoutSec 8 -ErrorAction Stop
            $Sw.Stop()
            $Rows.Add([PSCustomObject]@{
                Attempt     = $Attempt
                Path        = $Path
                Status      = [int]$Resp.StatusCode
                Ms          = $Sw.ElapsedMilliseconds
                Server      = $Resp.Headers["Server"]
                VercelCache = $Resp.Headers["x-vercel-cache"]
                VercelId    = $Resp.Headers["x-vercel-id"]
            })
        } catch {
            $Sw.Stop()
            $All200 = $false
            $Code = 0
            if ($_.Exception.Response -and $_.Exception.Response.StatusCode) {
                $Code = [int]$_.Exception.Response.StatusCode
            }
            $Rows.Add([PSCustomObject]@{
                Attempt     = $Attempt
                Path        = $Path
                Status      = $Code
                Ms          = $Sw.ElapsedMilliseconds
                Server      = ""
                VercelCache = ""
                VercelId    = $_.Exception.Message.Split("`n")[0]
            })
        }
    }

    $Rows | Format-Table -AutoSize
    if ($All200) {
        Write-Host "[PASS] All 5 routes returned HTTP 200."
        break
    }
    if ($Attempt -lt $PollAttempts) {
        Start-Sleep -Seconds $PollDelaySec
    }
}

if (-not $SkipPlaywright) {
    $env:STARMAPS_LIVE_URL = $BaseUrl
    npx playwright test tests/starmaps13_live_smoke.spec.mjs --workers=1 --reporter=list
    $Exit = $LASTEXITCODE
    Remove-Item Env:STARMAPS_LIVE_URL -ErrorAction SilentlyContinue
    exit $Exit
}
