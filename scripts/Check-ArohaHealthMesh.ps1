$ports = @(3013, 8000, 8085)
$expectedTailscaleIp = "100.64.150.117"

Write-Output "=== 1. Tailscale Status & IP Check ==="
$tsIp = $null
$tsCmd = Get-Command tailscale -ErrorAction SilentlyContinue
if ($tsCmd) {
  try {
    $tsIpRaw = (& tailscale ip -4 2>$null | Select-Object -First 1)
    if ($tsIpRaw) { $tsIp = $tsIpRaw.Trim() }
  } catch { $tsIp = $null }

  Write-Output "Local Tailscale IPv4: $(if ($tsIp) { $tsIp } else { 'Unavailable / Tailscale stopped' })"
  if ($tsIp -and ($tsIp -ne $expectedTailscaleIp)) {
    Write-Output "Note: Local Tailscale IP ($tsIp) differs from reference IP ($expectedTailscaleIp)."
  }

  Write-Output "--- Tailscale Peers (tailscale status) ---"
  & tailscale status 2>$null
} else {
  Write-Output "tailscale CLI not found in PATH."
}

Write-Output ""
Write-Output "=== 2. TCP Listener & /health Probe (Ports 3013, 8000, 8085) ==="
$hostsToProbe = @("127.0.0.1")
if ($tsIp) { $hostsToProbe += $tsIp }
if ($expectedTailscaleIp -notin $hostsToProbe) { $hostsToProbe += $expectedTailscaleIp }

foreach ($p in $ports) {
  $listeners = Get-NetTCPConnection -LocalPort $p -State Listen -ErrorAction SilentlyContinue
  $listenSummary = if ($listeners) {
    ($listeners | ForEach-Object { "$($_.LocalAddress):$($_.LocalPort) (PID $($_.OwningProcess))" }) -join ", "
  } else {
    "No local listener"
  }
  Write-Output "Port $p listeners: $listenSummary"

  foreach ($h in $hostsToProbe) {
    $tcpOk = $false
    try {
      $tcpOk = Test-NetConnection -ComputerName $h -Port $p -InformationLevel Quiet -WarningAction SilentlyContinue
    } catch { $tcpOk = $false }

    if (-not $tcpOk) {
      Write-Output "  [$h`:$p] TCP closed/unreachable"
      continue
    }

    try {
      $resp = Invoke-WebRequest -Uri "http://$h`:$p/health" -TimeoutSec 4 -UseBasicParsing -ErrorAction Stop
      $snippet = ($resp.Content -replace '\s+', ' ').Trim()
      if ($snippet.Length -gt 140) { $snippet = $snippet.Substring(0, 140) + "..." }
      Write-Output "  [$h`:$p]/health -> HTTP $($resp.StatusCode) | $snippet"
    } catch {
      $respProp = $_.Exception.PSObject.Properties['Response']
      $statusCode = if ($respProp -and $respProp.Value -and $respProp.Value.StatusCode) { [int]$respProp.Value.StatusCode } else { $null }
      $msg = if ($statusCode) { "HTTP $statusCode" } else { $_.Exception.Message }
      Write-Output "  [$h`:$p]/health -> FAILED ($msg)"
    }
  }
}

Write-Output ""
Write-Output "=== 3. Tailscale Peer Latency & Port Reachability ==="
if ($tsCmd) {
  $tsJsonRaw = (& tailscale status --json 2>$null)
  if ($tsJsonRaw) {
    try {
      $tsJson = $tsJsonRaw | ConvertFrom-Json
      if ($tsJson.Peer) {
        foreach ($prop in $tsJson.Peer.PSObject.Properties) {
          $peer = $prop.Value
          $peerIp = ($peer.TailscaleIPs | Where-Object { $_ -match '^\d+\.\d+\.\d+\.\d+$' } | Select-Object -First 1)
          if ($peerIp) {
            $pingOk = Test-Connection -ComputerName $peerIp -Count 1 -Quiet -ErrorAction SilentlyContinue
            Write-Output "  Peer $($peer.HostName) ($peerIp) | Online=$($peer.Online) | Ping1x=$pingOk"
          }
        }
      }
    } catch {
      Write-Output "Could not parse tailscale status --json: $($_.Exception.Message)"
    }
  }
}