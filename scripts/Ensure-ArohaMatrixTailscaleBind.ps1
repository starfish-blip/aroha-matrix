param(
    [string]$TailscaleIp = "100.64.150.117",
    [switch]$ApplyFix
)

$ErrorActionPreference = "Stop"
$RepoRoot  = "C:\dev\aroha\aroha-matrix"
$Utf8NoBom = New-Object System.Text.UTF8Encoding($false)
$Stamp     = Get-Date -Format "yyyyMMdd_HHmmss"
$ParserCjs = Join-Path $RepoRoot "scripts\parse_pm2_jlist.cjs"
Set-Location $RepoRoot

function Get-AppSockets {
    $PrevEap = $ErrorActionPreference
    $ErrorActionPreference = "Continue"
    $RawJson = (pm2 jlist 2>$null) | node $ParserCjs "aroha-matrix-app"
    $ErrorActionPreference = $PrevEap
    if (-not $RawJson -or $RawJson -eq "null") {
        throw "PM2 process 'aroha-matrix-app' not found."
    }
    $AppProc = $RawJson | ConvertFrom-Json

    $Pids = @([int]$AppProc.pid)
    $Children = Get-CimInstance Win32_Process -Filter ("ParentProcessId = {0}" -f $AppProc.pid) -ErrorAction SilentlyContinue
    if ($Children) { $Pids += $Children | ForEach-Object { [int]$_.ProcessId } }

    $Sockets = Get-NetTCPConnection -State Listen -ErrorAction SilentlyContinue |
        Where-Object { $Pids -contains $_.OwningProcess } |
        Select-Object LocalAddress, LocalPort, OwningProcess

    return @{ Proc = $AppProc; Sockets = $Sockets }
}

$Info     = Get-AppSockets
$Proc     = $Info.Proc
$ExecPath = $Proc.pm_exec_path
$EcoPath  = Join-Path $RepoRoot "ecosystem.config.cjs"

$DetectedPort = 8080
if ($Info.Sockets) {
    $DetectedPort = ($Info.Sockets | Select-Object -First 1).LocalPort
} elseif ($Proc.port) {
    $DetectedPort = [int]$Proc.port
}

$AlreadyWildcard = $false
if ($Info.Sockets) {
    $WildcardMatch = $Info.Sockets | Where-Object {
        $_.LocalPort -eq $DetectedPort -and ($_.LocalAddress -eq "0.0.0.0" -or $_.LocalAddress -eq "::")
    }
    if ($WildcardMatch) { $AlreadyWildcard = $true }
}

Write-Host ("aroha-matrix-app pid={0} | port={1} | wildcard={2} | exec={3}" -f $Proc.pid, $DetectedPort, $AlreadyWildcard, $ExecPath)

if (-not $AlreadyWildcard -and $ApplyFix) {
    if ($ExecPath -and (Test-Path $ExecPath) -and ($ExecPath -match '\.(js|cjs|mjs|py)$')) {
        $RawExec = [System.IO.File]::ReadAllText($ExecPath)
        $NewExec = $RawExec -replace "(['""])127\.0\.0\.1\1", "'0.0.0.0'"
        if ($NewExec -ne $RawExec) {
            Copy-Item -Path $ExecPath -Destination ("{0}.bak_{1}" -f $ExecPath, $Stamp) -Force
            [System.IO.File]::WriteAllText($ExecPath, $NewExec, $Utf8NoBom)
            Write-Host "  Patched $ExecPath -> 0.0.0.0"
        }
    }
    $env:HOST = "0.0.0.0"
    if (Test-Path $EcoPath) {
        pm2 startOrReload $EcoPath --only aroha-matrix-app --update-env
    } else {
        pm2 restart aroha-matrix-app --update-env
    }
    Start-Sleep -Seconds 2
    pm2 save --force
}

$FailedAny = $false
foreach ($TargetHost in @("127.0.0.1", $TailscaleIp)) {
    $Url = "http://${TargetHost}:${DetectedPort}/chladni_live.html"
    try {
        $R = Invoke-WebRequest -Uri $Url -UseBasicParsing -TimeoutSec 3
        Write-Host ("  [PASS] {0} -> HTTP {1}" -f $Url, $R.StatusCode)
    } catch {
        Write-Host ("  [FAIL] {0} -> {1}" -f $Url, $_.Exception.Message)
        $FailedAny = $true
    }
}

if ($FailedAny) {
    Write-Warning "One or more endpoints failed reachability. Re-run with -ApplyFix or verify Windows Firewall inbound TCP port $DetectedPort for 100.64.0.0/10."
}