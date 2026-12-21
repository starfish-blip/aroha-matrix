$ErrorActionPreference = 'Stop'
Set-Location 'C:\dev\aroha\aroha-matrix'
$utf8NoBom = [System.Text.UTF8Encoding]::new($false)

function Write-Step {
    param([string]$Message, [string]$Level = 'INFO')
    $ts = (Get-Date).ToString('yyyy-MM-ddTHH:mm:ssK')
    Write-Host "[$ts] [$Level] $Message"
}

# A. Inspect PM2 logs and all listening Node ports to diagnose why 3013 refused connection
Write-Step "Checking PM2 logs for aroha-matrix-app..."
& pm2 logs aroha-matrix-app --lines 25 --nostream

Write-Step "Checking active listening TCP ports for node.exe..."
$nodePids = Get-Process -Name 'node' -ErrorAction SilentlyContinue | Select-Object -ExpandProperty Id
$listeningPorts = @()
if ($nodePids) {
    $conns = Get-NetTCPConnection -State Listen -ErrorAction SilentlyContinue | Where-Object { $nodePids -contains $_.OwningProcess }
    foreach ($c in $conns) {
        Write-Host ("  PID={0} LocalAddress={1} LocalPort={2}" -f $c.OwningProcess, $c.LocalAddress, $c.LocalPort)
        $listeningPorts += [int]$c.LocalPort
    }
}

$candidatePorts = @($listeningPorts + @(3013, 8080, 3000, 3001, 8000)) | Select-Object -Unique
$liveBaseUrl = $null

foreach ($p in $candidatePorts) {
    try {
        $resp = Invoke-WebRequest -Uri "http://127.0.0.1:$p/api/v35/status" -Method GET -TimeoutSec 2 -UseBasicParsing
        if ($resp.StatusCode -eq 200) {
            $liveBaseUrl = "http://127.0.0.1:$p"
            Write-Step "Found live v35 runtime at $liveBaseUrl/api/v35/status (HTTP 200)" "OK"
            Write-Host $resp.Content
            break
        }
    }
    catch {
        # Continue checking ports
    }
}

if (-not $liveBaseUrl) {
    Write-Step "Tail of server.cjs for port/listen inspection:" "WARN"
    Get-Content -Path (Join-Path $PWD 'server.cjs') -Tail 35
    throw "No active listener responded HTTP 200 on /api/v35/status across ports: $($candidatePorts -join ', ')"
}

# B. Run live smoke tests + JSONL ledger verification against discovered $liveBaseUrl
$resBody = '{"actor":"live-hud-smoke","label":"Schumann-408.3-Live","seed":"live-seed-hud"}'
$resResp = Invoke-WebRequest -Uri "$liveBaseUrl/api/v35/resonance-lab/execute" -Method POST -ContentType 'application/json' -Body $resBody -TimeoutSec 5 -UseBasicParsing
Write-Step "POST $liveBaseUrl/api/v35/resonance-lab/execute -> HTTP $($resResp.StatusCode)" "OK"

$govBody = '{"proposalId":"live-gov-hud","agentId":"aroha-matrix-operator","requiredScope":"EXECUTE_RESONANCE_LAB","riskTier":"ELEVATED","targetResource":"chladni_live:workstation"}'
$govResp = Invoke-WebRequest -Uri "$liveBaseUrl/api/v35/governance/evaluate" -Method POST -ContentType 'application/json' -Body $govBody -TimeoutSec 5 -UseBasicParsing
Write-Step "POST $liveBaseUrl/api/v35/governance/evaluate -> HTTP $($govResp.StatusCode)" "OK"

$drawerResp = Invoke-WebRequest -Uri "$liveBaseUrl/js/aroha-v35-governance-drawer.js" -Method GET -TimeoutSec 3 -UseBasicParsing
Write-Step "GET $liveBaseUrl/js/aroha-v35-governance-drawer.js -> HTTP $($drawerResp.StatusCode) (bytes=$($drawerResp.Content.Length))" "OK"

$ledgerPath = Join-Path $PWD 'logs\puna_telemetry_ledger.jsonl'
$verifierCjs = Join-Path $PWD 'scripts\verify-ledger-chain.cjs'
& node $verifierCjs $ledgerPath
if ($LASTEXITCODE -ne 0) {
    throw "Ledger chain verification failed ($LASTEXITCODE)"
}

# C. Strict Sanitization & commit UI drawer + runner
$sanitizePath = Join-Path $PWD 'scripts\Sanitize-ArohaV35Sources.ps1'
if (Test-Path $sanitizePath) {
    & powershell -NoProfile -ExecutionPolicy Bypass -File $sanitizePath -Strict
    if ($LASTEXITCODE -ne 0) {
        throw "Sanitize-ArohaV35Sources.ps1 -Strict failed ($LASTEXITCODE)"
    }
}

& git add public/js/aroha-v35-governance-drawer.js public/chladni_live.html scripts/Run-ArohaV35LiveAndDrawer.ps1
$staged = & git diff --cached --name-only
if (-not [string]::IsNullOrWhiteSpace(($staged -join ''))) {
    $msgFile = Join-Path $env:TEMP ("aroha_commit_ui_drawer_" + [Guid]::NewGuid().ToString("N") + ".txt")
    $commitMsg = @"
feat(aroha-v35): add live Governance and Mauri Telemetry drawer to Chladni workstation

- Add public/js/aroha-v35-governance-drawer.js wired to /api/v35/* endpoints
- Inject deferred drawer script into public/chladni_live.html (Alt+G toggle)
- Verify live HTTP 200 endpoints, JSONL ledger hash continuity, and strict sanitization
"@
    try {
        [System.IO.File]::WriteAllText($msgFile, $commitMsg, $utf8NoBom)
        & git commit -F $msgFile
        if ($LASTEXITCODE -ne 0) { throw "git commit failed ($LASTEXITCODE)" }
        Write-Step "Committed AROHA v35 Governance & Telemetry Drawer cleanly." "OK"
        & git log -1 --stat
    }
    finally {
        if (Test-Path $msgFile) {
            Remove-Item -Path $msgFile -Force -ErrorAction SilentlyContinue
        }
    }
}