$ErrorActionPreference = "Stop"

$HostIp     = "100.64.150.117"
$StateUrl   = "http://${HostIp}:3013/api/v1/portal/state"
$OutputPath = "C:\dev\aroha\aroha-matrix\phase3_preset.json"
$utf8NoBom  = New-Object System.Text.UTF8Encoding($false)

Write-Host "[*] Reading portal state from $StateUrl..." -ForegroundColor Cyan
$state = Invoke-RestMethod -Uri $StateUrl -Method Get
$token = $state.phase2_progression.phase2_token

if ([string]::IsNullOrWhiteSpace($token)) {
    $token = "aroha-zenith-26-master"
    Write-Warning "phase2_token was empty in portal state; falling back to '$token'."
} else {
    Write-Host "[+] Active phase2_token: $token" -ForegroundColor Green
}

$queryParams = @{
    token        = $token
    phase2_token = $token
}
$headers = @{
    Authorization    = "Bearer $token"
    "X-Phase2-Token" = $token
}

$saved = $false
foreach ($port in @(3013, 8000)) {
    $presetUrl = "http://${HostIp}:${port}/api/v1/portal/phase3/preset.json"
    try {
        Write-Host "[*] Querying $presetUrl..." -ForegroundColor Yellow
        $preset = Invoke-RestMethod -Uri $presetUrl -Method Get -Body $queryParams -Headers $headers
        $jsonFormatted = ($preset | ConvertTo-Json -Depth 10) -replace "`r`n", "`n"

        $outDir = Split-Path -Parent $OutputPath
        if (-not (Test-Path $outDir)) {
            New-Item -ItemType Directory -Path $outDir -Force | Out-Null
        }

        [System.IO.File]::WriteAllText($OutputPath, ($jsonFormatted + "`n"), $utf8NoBom)

        $bytes = [System.IO.File]::ReadAllBytes($OutputPath)
        $hasBom = ($bytes.Length -ge 3 -and $bytes[0] -eq 0xEF -and $bytes[1] -eq 0xBB -and $bytes[2] -eq 0xBF)

        Write-Host "[+] Saved preset from port ${port} -> $OutputPath ($($bytes.Length) bytes, UTF8-NoBOM: $(-not $hasBom))" -ForegroundColor Green
        Write-Output $jsonFormatted
        $saved = $true
        break
    } catch {
        Write-Warning "Port ${port} failed: $($_.Exception.Message)"
    }
}

if (-not $saved) {
    Write-Error "Could not retrieve /api/v1/portal/phase3/preset.json from port 3013 or 8000."
    exit 1
}