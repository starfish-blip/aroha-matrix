$ErrorActionPreference = 'Stop'
Set-Location 'C:\dev\aroha\aroha-matrix'

$baseUrl = 'http://127.0.0.1:8080'

function Write-Step {
    param([string]$Message, [string]$Level = 'INFO')
    $ts = (Get-Date).ToString('yyyy-MM-ddTHH:mm:ssK')
    Write-Host "[$ts] [$Level] $Message"
}

# 1. Probe GET /api/v35/status and GET /api/living-state on port 3013
$statusResp = Invoke-WebRequest -Uri "$baseUrl/api/v35/status" -Method GET -TimeoutSec 5 -UseBasicParsing
if ($statusResp.StatusCode -ne 200) {
    throw "Expected HTTP 200 from /api/v35/status, got $($statusResp.StatusCode)"
}
Write-Step "GET $baseUrl/api/v35/status -> HTTP 200 OK" "OK"
Write-Host $statusResp.Content

$livingGetResp = Invoke-WebRequest -Uri "$baseUrl/api/living-state" -Method GET -TimeoutSec 5 -UseBasicParsing
Write-Step "GET $baseUrl/api/living-state -> HTTP $($livingGetResp.StatusCode)" "OK"

# 2. Smoke-test POST /api/living-state (Priorities 4 & 5)
$livingPostBody = '{"actor":"live-port3013-check","reason":"schumann-408.3-sync","acoustic":{"baseFrequencyHz":408.3,"binauralOffsetHz":7.83,"chladniModeM":3,"chladniModeN":5,"gainNormalized":0.35},"telemetry":{"harmonicSaturationRatio":0.1,"systemLoadRatio":0.25,"meshJitterMs":8}}'
$livingPostResp = Invoke-WebRequest -Uri "$baseUrl/api/living-state" -Method POST -ContentType 'application/json' -Body $livingPostBody -TimeoutSec 5 -UseBasicParsing
Write-Step "POST $baseUrl/api/living-state -> HTTP $($livingPostResp.StatusCode)" "OK"

# 3. Smoke-test POST /api/v35/resonance-lab/execute (Priority 7 -> Priority 6 Graph)
$resBody = '{"actor":"live-port3013-check","label":"Schumann-408.3-Live","seed":"live-seed-3013"}'
$resResp = Invoke-WebRequest -Uri "$baseUrl/api/v35/resonance-lab/execute" -Method POST -ContentType 'application/json' -Body $resBody -TimeoutSec 5 -UseBasicParsing
Write-Step "POST $baseUrl/api/v35/resonance-lab/execute -> HTTP $($resResp.StatusCode)" "OK"
Write-Host $resResp.Content

# 4. Smoke-test POST /api/v35/governance/evaluate (Priority 8)
$govBody = '{"proposalId":"live-gov-3013","agentId":"aroha-matrix-operator","requiredScope":"EXECUTE_RESONANCE_LAB","riskTier":"ELEVATED","targetResource":"resonance_lab:live"}'
$govResp = Invoke-WebRequest -Uri "$baseUrl/api/v35/governance/evaluate" -Method POST -ContentType 'application/json' -Body $govBody -TimeoutSec 5 -UseBasicParsing
Write-Step "POST $baseUrl/api/v35/governance/evaluate -> HTTP $($govResp.StatusCode)" "OK"
Write-Host $govResp.Content

# 5. Probe GET /api/v35/knowledge-graph (Priority 6)
$kgResp = Invoke-WebRequest -Uri "$baseUrl/api/v35/knowledge-graph" -Method GET -TimeoutSec 5 -UseBasicParsing
Write-Step "GET $baseUrl/api/v35/knowledge-graph -> HTTP $($kgResp.StatusCode) (bytes=$($kgResp.Content.Length))" "OK"

# 6. Verify SHA-256 hash continuity in logs\puna_telemetry_ledger.jsonl
$ledgerPath = Join-Path $PWD 'logs\puna_telemetry_ledger.jsonl'
$verifierCjs = Join-Path $PWD 'scripts\verify-ledger-chain.cjs'
& node $verifierCjs $ledgerPath
if ($LASTEXITCODE -ne 0) {
    throw "Ledger hash verification failed ($LASTEXITCODE)"
}

Write-Step "Tail of logs\puna_telemetry_ledger.jsonl:" "OK"
Get-Content -Path $ledgerPath -Tail 4