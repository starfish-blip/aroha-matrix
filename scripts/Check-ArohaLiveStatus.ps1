param(
  [string]$PrimaryUrl = 'https://starmaps13.com',
  [string]$FallbackVercelUrl = ''
)

$ErrorActionPreference = 'Stop'

function Test-EndpointMatrix {
  param([string]$BaseUrl)
  $base = $BaseUrl.TrimEnd('/')
  $uriObj = [Uri]$base
  Write-Host "`n=== Auditing Live Endpoint: $base ===" -ForegroundColor Cyan

  try {
    $ips = [System.Net.Dns]::GetHostAddresses($uriObj.Host) | ForEach-Object { $_.IPAddressToString }
    Write-Host ("DNS ({0}): {1}" -f $uriObj.Host, ($ips -join ', ')) -ForegroundColor DarkGray
  } catch {
    Write-Host ("DNS lookup failed for {0}: {1}" -f $uriObj.Host, $_.Exception.Message) -ForegroundColor Red
    return $false
  }

  $routes = @(
    @{ Path = '/';                               Expect = 'html' },
    @{ Path = '/aroha_journey.html';             Expect = 'html' },
    @{ Path = '/aroha_sound_object.html';        Expect = 'html' },
    @{ Path = '/js/aroha-hopf-engine.js';        Expect = 'js'   },
    @{ Path = '/js/aroha-journey-chapters.js';   Expect = 'js'   },
    @{ Path = '/js/aroha-sound-object-engine.js';Expect = 'js'   },
    @{ Path = '/js/aroha-tinylev-serial.js';     Expect = 'js'   },
    @{ Path = '/js/aroha-tinylev-choreographer.js'; Expect = 'js' },
    @{ Path = '/js/aroha-live-bus.js';           Expect = 'js'   },
    @{ Path = '/js/aroha-reel-recorder.js';      Expect = 'js'   },
    @{ Path = '/sw.js';                          Expect = 'js'   }
  )

  $allOk = $true
  $swContent = ''

  foreach ($r in $routes) {
    $full = $base + $r.Path
    try {
      $resp = Invoke-WebRequest -Uri $full -UseBasicParsing -TimeoutSec 20
      $code = [int]$resp.StatusCode
      $ct   = [string]$resp.Headers['Content-Type']
      $srv  = [string]$resp.Headers['Server']
      $vid  = [string]$resp.Headers['X-Vercel-Id']
      $edge = if ($vid) { "Vercel ($vid)" } elseif ($srv) { $srv } else { 'unknown-edge' }

      $mimeOk = if ($r.Expect -eq 'js') {
        ($ct -notmatch 'text/html' -and $ct -match 'javascript|ecmascript')
      } else {
        ($ct -match 'text/html')
      }

      if ($code -eq 200 -and $mimeOk) {
        Write-Host ("  [PASS] 200 {0,-34} | {1} | {2}" -f $r.Path, $ct, $edge) -ForegroundColor Green
      } else {
        Write-Host ("  [FAIL] {0} {1,-34} | {2} | {3}" -f $code, $r.Path, $ct, $edge) -ForegroundColor Red
        $allOk = $false
      }

      if ($r.Path -eq '/sw.js') { $swContent = [string]$resp.Content }
    } catch {
      Write-Host ("  [FAIL] ERR {0,-34} | {1}" -f $r.Path, $_.Exception.Message) -ForegroundColor Red
      $allOk = $false
    }
  }

  if ($swContent) {
    $requiredInSw = @(
      '/aroha_journey.html',
      '/aroha_sound_object.html',
      '/js/aroha-hopf-engine.js',
      '/js/aroha-journey-chapters.js',
      '/js/aroha-sound-object-engine.js',
      '/js/aroha-tinylev-serial.js',
      '/js/aroha-tinylev-choreographer.js',
      '/js/aroha-live-bus.js',
      '/js/aroha-reel-recorder.js'
    )
    $missingSw = @($requiredInSw | Where-Object { $swContent -notlike "*$_*" })
    if ($missingSw.Count -eq 0) {
      Write-Host "  [PASS] Live /sw.js precache contains all 9 core Journey & Sound-Object assets." -ForegroundColor Green
    } else {
      Write-Host ("  [FAIL] Live /sw.js missing: {0}" -f ($missingSw -join ', ')) -ForegroundColor Red
      $allOk = $false
    }
  }

  return $allOk
}

$okPrimary = Test-EndpointMatrix -BaseUrl $PrimaryUrl
$okFallback = $true
if (-not [string]::IsNullOrWhiteSpace($FallbackVercelUrl)) {
  $okFallback = Test-EndpointMatrix -BaseUrl $FallbackVercelUrl
}

if (-not ($okPrimary -and $okFallback)) {
  Write-Host "`nLIVE STATUS CHECK FOUND ISSUES." -ForegroundColor Red
  exit 1
}
Write-Host "`nLIVE STATUS CHECK PASSED." -ForegroundColor Green
exit 0