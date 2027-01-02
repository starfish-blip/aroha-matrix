param(
  [string]$RepoRoot = 'C:\dev\aroha\aroha-matrix',
  [int]$Port = 8080,
  [string]$LiveUrl = 'https://starmaps13.com',
  [switch]$Deploy,
  [switch]$RunLiveSmokeOnly,
  [switch]$AllowDirty
)

$ErrorActionPreference = 'Stop'
if (-not (Test-Path $RepoRoot)) { throw "Repo not found at $RepoRoot" }
Set-Location $RepoRoot

$StrictUtf8 = New-Object System.Text.UTF8Encoding($false, $true)
$GateResults = New-Object System.Collections.Generic.List[object]

function Add-GateResult {
  param([string]$Gate, [string]$Status, [string]$Detail)
  $GateResults.Add([PSCustomObject]@{ Gate = $Gate; Status = $Status; Detail = $Detail })
  $color = switch ($Status) {
    'PASS' { 'Green' }
    'FAIL' { 'Red' }
    'WARN' { 'Yellow' }
    default { 'DarkGray' }
  }
  Write-Host ("[{0}] {1}: {2}" -f $Status, $Gate, $Detail) -ForegroundColor $color
}

function Resolve-Exe {
  param([string[]]$Names)
  foreach ($n in $Names) {
    $cmd = Get-Command $n -ErrorAction SilentlyContinue | Select-Object -First 1
    if ($cmd) { return $cmd.Source }
  }
  return $null
}

function Test-Utf8NoBom {
  param([string]$Path)
  $b = [System.IO.File]::ReadAllBytes($Path)
  $bom8  = ($b.Length -ge 3 -and $b[0] -eq 0xEF -and $b[1] -eq 0xBB -and $b[2] -eq 0xBF)
  $bom16 = ($b.Length -ge 2 -and (($b[0] -eq 0xFF -and $b[1] -eq 0xFE) -or ($b[0] -eq 0xFE -and $b[1] -eq 0xFF)))
  $valid = $true
  try { [void]$StrictUtf8.GetString($b) } catch { $valid = $false }
  return (-not $bom8 -and -not $bom16 -and $valid -and $b.Length -gt 0)
}

function Test-VercelPatternMatch {
  param([string]$Pattern, [string]$TestPath)
  if ([string]::IsNullOrWhiteSpace($Pattern)) { return $false }
  if ($Pattern -eq $TestPath) { return $true }
  if ($Pattern -match '^/js/(:[A-Za-z0-9_]+\*|\(\.\*\)|\*)$' -and $TestPath -like '/js/*') {
    return $true
  }
  $rx = $Pattern
  if ($rx -notmatch '[\^\$\(\)\[\]\+\?]') {
    $rx = [regex]::Escape($rx)
    $rx = $rx -replace ':[A-Za-z0-9_]+\\\*', '.*'
    $rx = $rx -replace ':[A-Za-z0-9_]+', '[^/]+'
    $rx = '^' + $rx + '$'
  } else {
    $rx = $rx -replace ':[A-Za-z0-9_]+\*', '.*'
    $rx = $rx -replace ':[A-Za-z0-9_]+', '[^/]+'
    if (-not $rx.StartsWith('^')) { $rx = '^' + $rx }
    if (-not $rx.EndsWith('$'))   { $rx = $rx + '$' }
  }
  try {
    return [regex]::IsMatch($TestPath, $rx)
  } catch {
    return $false
  }
}

function Invoke-LiveProbe {
  param([string]$BaseUrl)
  $base = $BaseUrl.TrimEnd('/')
  $probes = @(
    @{ Path = '/aroha_journey.html';             Expect = 'html' },
    @{ Path = '/aroha_sound_object.html';        Expect = 'html' },
    @{ Path = '/js/aroha-hopf-engine.js';        Expect = 'js'   },
    @{ Path = '/js/aroha-sound-object-engine.js';Expect = 'js'   },
    @{ Path = '/js/aroha-tinylev-serial.js';     Expect = 'js'   },
    @{ Path = '/js/aroha-live-bus.js';           Expect = 'js'   },
    @{ Path = '/js/aroha-reel-recorder.js';      Expect = 'js'   },
    @{ Path = '/js/aroha-tinylev-choreographer.js'; Expect = 'js'   }
  )

  $probeErrors = New-Object System.Collections.Generic.List[string]
  foreach ($p in $probes) {
    $uri = $base + $p.Path
    try {
      $resp = Invoke-WebRequest -Uri $uri -UseBasicParsing -TimeoutSec 20
      $ct = ''
      if ($resp.Headers['Content-Type']) { $ct = [string]$resp.Headers['Content-Type'] }
      $code = [int]$resp.StatusCode
      if ($code -ne 200) {
        $probeErrors.Add("HTTP $code on $uri")
        Write-Host ("  FAIL: HTTP {0} {1}" -f $code, $uri) -ForegroundColor Red
        continue
      }
      if ($p.Expect -eq 'js' -and ($ct -match 'text/html' -or $ct -notmatch 'javascript|ecmascript')) {
        $probeErrors.Add("Bad JS MIME on $uri ($ct)")
        Write-Host ("  FAIL: Bad MIME '{0}' on {1}" -f $ct, $uri) -ForegroundColor Red
        continue
      }
      if ($p.Expect -eq 'html' -and $ct -notmatch 'text/html') {
        $probeErrors.Add("Bad HTML MIME on $uri ($ct)")
        Write-Host ("  FAIL: Bad MIME '{0}' on {1}" -f $ct, $uri) -ForegroundColor Red
        continue
      }
      Write-Host ("  PASS: HTTP 200 {0} ({1})" -f $p.Path, $ct) -ForegroundColor Green
    } catch {
      $probeErrors.Add("Request error on $uri : $($_.Exception.Message)")
      Write-Host ("  FAIL: {0} -> {1}" -f $uri, $_.Exception.Message) -ForegroundColor Red
    }
  }
  return $probeErrors
}

$OverallFailed = $false

# ==============================================================================
# LIVE-SMOKE-ONLY FAST PATH
# ==============================================================================
if ($RunLiveSmokeOnly) {
  Write-Host "=== Running Live Smoke & MIME Probe Only ($LiveUrl) ===" -ForegroundColor Cyan
  $smokePath = Join-Path $RepoRoot 'scripts\smoke-live-starmaps13.mjs'
  if (Test-Path $smokePath) {
    & node $smokePath
    if ($LASTEXITCODE -ne 0) {
      Add-GateResult 'Live Smoke Script' 'FAIL' "smoke-live-starmaps13.mjs exited $LASTEXITCODE"
      $OverallFailed = $true
    } else {
      Add-GateResult 'Live Smoke Script' 'PASS' 'scripts/smoke-live-starmaps13.mjs passed'
    }
  } else {
    Add-GateResult 'Live Smoke Script' 'WARN' 'scripts/smoke-live-starmaps13.mjs not found'
  }

  $errs = Invoke-LiveProbe -BaseUrl $LiveUrl
  if ($errs.Count -gt 0) {
    Add-GateResult 'Live MIME & Route Probe' 'FAIL' ($errs -join '; ')
    $OverallFailed = $true
  } else {
    Add-GateResult 'Live MIME & Route Probe' 'PASS' "All 8 journey/sound-object routes returned 200 with valid MIME on $LiveUrl"
  }

  Write-Host "`n=== Release Gate Summary ===" -ForegroundColor Cyan
  $GateResults | Format-Table -AutoSize
  if ($OverallFailed) { exit 1 }
  exit 0
}

# ==============================================================================
# GATE 1: Repo Health, Stray .bak Check, Encoding & Git Clean Guard
# ==============================================================================
Write-Host "=== [Gate 1/5] Repo, Encoding & Git Guard ===" -ForegroundColor Cyan
$requiredFiles = @(
  'package.json',
  'vercel.json',
  'public\aroha_journey.html',
  'public\aroha_sound_object.html',
  'public\js\aroha-live-bus.js',
  'public\js\aroha-reel-recorder.js',
  'public\js\aroha-tinylev-choreographer.js',
  'docs\AROHA_JOURNEY_SOUND_OBJECT_MAP.md',
  'hardware\tinylev_aroha_frame.scad',
  'scripts\Generate-TinyLevHardware.ps1',
  'scripts\Invoke-ArohaSuite.ps1',
  'scripts\Verify-ArohaJourney.ps1',
  'scripts\Verify-ArohaSoundObject.ps1',
  'scripts\Verify-ArohaLiveBus.ps1',
  'scripts\Verify-ArohaOfflinePwa.ps1',
  'scripts\Release-ArohaPortal.ps1'
)

$missingOrBad = New-Object System.Collections.Generic.List[string]
foreach ($rel in $requiredFiles) {
  $full = Join-Path $RepoRoot $rel
  if (-not (Test-Path $full)) {
    $missingOrBad.Add("Missing: $rel")
  } elseif (-not (Test-Utf8NoBom -Path $full)) {
    $missingOrBad.Add("Invalid UTF-8 or BOM: $rel")
  }
}

$bakFiles = @(Get-ChildItem -Path $RepoRoot -Recurse -File -Filter '*.bak' -ErrorAction SilentlyContinue |
  Where-Object { $_.FullName -notmatch '\\node_modules\\|\\\.git\\|\\\.vercel\\' })
if ($bakFiles.Count -gt 0) {
  Add-GateResult 'Stray .bak Check' 'WARN' ("Found {0} .bak files (archive or remove before commit)" -f $bakFiles.Count)
} else {
  Add-GateResult 'Stray .bak Check' 'PASS' 'No stray .bak files in repo'
}

if ($missingOrBad.Count -gt 0) {
  Add-GateResult 'Required Files & UTF-8' 'FAIL' ($missingOrBad -join '; ')
  $OverallFailed = $true
} else {
  Add-GateResult 'Required Files & UTF-8' 'PASS' ("All {0} required files present and UTF-8 no-BOM" -f $requiredFiles.Count)
}

$gitExe = Resolve-Exe @('git.exe', 'git')
if ($gitExe) {
  $branch = (& $gitExe rev-parse --abbrev-ref HEAD)
  $dirty = @(& $gitExe status --porcelain)
  Write-Host ("Git branch: {0} | Dirty entries: {1}" -f $branch, $dirty.Count) -ForegroundColor DarkGray
  if ($Deploy -and $dirty.Count -gt 0 -and -not $AllowDirty) {
    Add-GateResult 'Git Clean Guard' 'FAIL' ("Working tree has {0} uncommitted entries. Commit first or pass -AllowDirty." -f $dirty.Count)
    $OverallFailed = $true
  } elseif ($dirty.Count -gt 0) {
    Add-GateResult 'Git Clean Guard' 'WARN' ("Working tree dirty ({0} entries)" -f $dirty.Count)
  } else {
    Add-GateResult 'Git Clean Guard' 'PASS' "Working tree clean on $branch"
  }
}

# ==============================================================================
# GATE 2: vercel.json Rewrite & Output Directory Audit
# ==============================================================================
Write-Host "`n=== [Gate 2/5] vercel.json Rewrite Audit ===" -ForegroundColor Cyan
$vercelPath = Join-Path $RepoRoot 'vercel.json'
if (Test-Path $vercelPath) {
  try {
    $vc = [System.IO.File]::ReadAllText($vercelPath, $StrictUtf8) | ConvertFrom-Json
    $outDir = ''
    if ($vc.PSObject.Properties['outputDirectory']) { $outDir = [string]$vc.outputDirectory }

    $rules = New-Object System.Collections.Generic.List[object]
    if ($vc.PSObject.Properties['rewrites'] -and $vc.rewrites) {
      foreach ($r in $vc.rewrites) {
        $rules.Add([PSCustomObject]@{ Kind = 'rewrite'; Src = [string]$r.source; Dest = [string]$r.destination })
      }
    }
    if ($vc.PSObject.Properties['routes'] -and $vc.routes) {
      foreach ($r in $vc.routes) {
        if ($r.PSObject.Properties['src']) {
          $rules.Add([PSCustomObject]@{ Kind = 'route'; Src = [string]$r.src; Dest = [string]$r.dest })
        }
      }
    }

    Write-Host ("  outputDirectory: '{0}' | rules parsed: {1}" -f $outDir, $rules.Count) -ForegroundColor DarkGray
    foreach ($ru in $rules) {
      Write-Host ("  [{0}] {1} -> {2}" -f $ru.Kind, $ru.Src, $ru.Dest) -ForegroundColor DarkGray
    }

    $isPublicOutDir = ($outDir -match '^\.?/?public/?$')
    $testRoutes = @(
      '/aroha_journey.html',
      '/aroha_sound_object.html',
      '/js/aroha-hopf-engine.js',
      '/js/aroha-sound-object-engine.js',
      '/js/aroha-tinylev-serial.js',
      '/js/aroha-live-bus.js',
      '/js/aroha-reel-recorder.js'
    )
    $rewriteIssues = New-Object System.Collections.Generic.List[string]

    foreach ($tr in $testRoutes) {
      $matchedRule = $null
      foreach ($ru in $rules) {
        if (Test-VercelPatternMatch -Pattern $ru.Src -TestPath $tr) {
          $matchedRule = $ru
          break
        }
      }

      if ($matchedRule) {
        if ($tr -like '/js/*' -and $matchedRule.Dest -match 'index\.html') {
          $rewriteIssues.Add("$tr is hijacked by catch-all '$($matchedRule.Src) -> $($matchedRule.Dest)' (will serve text/html)")
        } elseif ($tr -like '*.html' -and $matchedRule.Dest -match 'index\.html' -and $tr -ne '/index.html') {
          $rewriteIssues.Add("$tr is hijacked by '$($matchedRule.Src) -> $($matchedRule.Dest)'")
        }
      } elseif (-not $isPublicOutDir) {
        $rewriteIssues.Add("No rewrite/route covers $tr and outputDirectory is not 'public'")
      }
    }

    if ($rewriteIssues.Count -gt 0) {
      Add-GateResult 'vercel.json Rewrites' 'FAIL' ($rewriteIssues -join '; ')
      Write-Host "  Run .\scripts\Patch-VercelArohaRewrites.ps1 -Apply to insert required rewrites ahead of catch-all." -ForegroundColor Yellow
      $OverallFailed = $true
    } else {
      Add-GateResult 'vercel.json Rewrites' 'PASS' 'All 7 HTML and /js/* routes resolve cleanly without catch-all hijack'
    }
  } catch {
    Add-GateResult 'vercel.json Rewrites' 'FAIL' "JSON parse error: $($_.Exception.Message)"
    $OverallFailed = $true
  }
}

# ==============================================================================
# GATE 3: All 5 Local Verification Suites
# ==============================================================================
Write-Host "`n=== [Gate 3/5] Local Playwright, Offline PWA & Portal Suites ===" -ForegroundColor Cyan

$psSuites = @(
  @{ Name = 'Verify-ArohaJourney.ps1';     Rel = 'scripts\Verify-ArohaJourney.ps1';     PassMsg = 'BOM, HTTP 200, WebGL2 FBO & UI checks passed' },
  @{ Name = 'Verify-ArohaSoundObject.ps1'; Rel = 'scripts\Verify-ArohaSoundObject.ps1'; PassMsg = 'BOM, HTTP 200, WebGL2 chord, OBJ, slew & ping ACK passed' },
  @{ Name = 'Verify-ArohaLiveBus.ps1';     Rel = 'scripts\Verify-ArohaLiveBus.ps1';     PassMsg = 'Cross-tab BroadcastChannel sculpt & panic sync passed' },
  @{ Name = 'Verify-ArohaOfflinePwa.ps1';  Rel = 'scripts\Verify-ArohaOfflinePwa.ps1';  PassMsg = 'Offline SW precache, WebGL2 & reel recorder passed' }
)

foreach ($suite in $psSuites) {
  if ($OverallFailed) {
    Add-GateResult $suite.Name 'SKIP' 'Skipped due to earlier gate failure'
    continue
  }
  Write-Host ("`n--- Running {0} ---" -f $suite.Name) -ForegroundColor Cyan
  & powershell.exe -NoProfile -ExecutionPolicy Bypass -File (Join-Path $RepoRoot $suite.Rel) -Port $Port
  if ($LASTEXITCODE -ne 0) {
    Add-GateResult $suite.Name 'FAIL' "Exited with code $LASTEXITCODE"
    $OverallFailed = $true
  } else {
    Add-GateResult $suite.Name 'PASS' $suite.PassMsg
  }
}

if (-not $OverallFailed) {
  Write-Host "`n--- Running npm run test:portal ---" -ForegroundColor Cyan
  $pkg = [System.IO.File]::ReadAllText((Join-Path $RepoRoot 'package.json'), $StrictUtf8) | ConvertFrom-Json
  $hasPortalTest = ($pkg.PSObject.Properties['scripts'] -and $pkg.scripts.PSObject.Properties['test:portal'])
  if (-not $hasPortalTest) {
    Add-GateResult 'npm run test:portal' 'FAIL' 'Script "test:portal" not defined in package.json'
    $OverallFailed = $true
  } else {
    $npmExe = Resolve-Exe @('npm.cmd', 'npm')
    if (-not $npmExe) {
      Add-GateResult 'npm run test:portal' 'FAIL' 'npm executable not found on PATH'
      $OverallFailed = $true
    } else {
      & $npmExe run test:portal
      if ($LASTEXITCODE -ne 0) {
        Add-GateResult 'npm run test:portal' 'FAIL' "Exited with code $LASTEXITCODE"
        $OverallFailed = $true
      } else {
        Add-GateResult 'npm run test:portal' 'PASS' 'Portal test suite passed'
      }
    }
  }
} else {
  Add-GateResult 'npm run test:portal' 'SKIP' 'Skipped due to earlier gate failure'
}

# ==============================================================================
# GATE 4 & 5: Optional Production Deploy + Live Smoke & MIME Verification
# ==============================================================================
if ($Deploy) {
  Write-Host "`n=== [Gate 4/5] Vercel Production Deploy ===" -ForegroundColor Cyan
  if ($OverallFailed) {
    Add-GateResult 'Vercel Prod Deploy' 'SKIP' 'Blocked because pre-flight gates failed'
    Add-GateResult 'Live Smoke & MIME'  'SKIP' 'Blocked because deploy did not run'
  } else {
    $vercelExe = Resolve-Exe @('vercel.cmd', 'vercel')
    if (-not $vercelExe) {
      Add-GateResult 'Vercel Prod Deploy' 'FAIL' 'vercel CLI not found on PATH'
      $OverallFailed = $true
    } else {
      & $vercelExe --prod --yes
      if ($LASTEXITCODE -ne 0) {
        Add-GateResult 'Vercel Prod Deploy' 'FAIL' "vercel --prod --yes exited $LASTEXITCODE"
        $OverallFailed = $true
      } else {
        Add-GateResult 'Vercel Prod Deploy' 'PASS' 'Production deploy completed'
        Write-Host "Waiting 5s for edge propagation..." -ForegroundColor DarkGray
        Start-Sleep -Seconds 5

        Write-Host "`n=== [Gate 5/5] Live Smoke & MIME Verification ($LiveUrl) ===" -ForegroundColor Cyan
        $smokePath = Join-Path $RepoRoot 'scripts\smoke-live-starmaps13.mjs'
        if (Test-Path $smokePath) {
          & node $smokePath
          if ($LASTEXITCODE -ne 0) {
            Add-GateResult 'Live Smoke Script' 'FAIL' "scripts/smoke-live-starmaps13.mjs exited $LASTEXITCODE"
            $OverallFailed = $true
          } else {
            Add-GateResult 'Live Smoke Script' 'PASS' 'scripts/smoke-live-starmaps13.mjs passed'
          }
        } else {
          Add-GateResult 'Live Smoke Script' 'WARN' 'scripts/smoke-live-starmaps13.mjs not found'
        }

        $liveErrs = Invoke-LiveProbe -BaseUrl $LiveUrl
        if ($liveErrs.Count -gt 0) {
          Add-GateResult 'Live MIME & Route Probe' 'FAIL' ($liveErrs -join '; ')
          $OverallFailed = $true
        } else {
          Add-GateResult 'Live MIME & Route Probe' 'PASS' "All 8 journey/sound-object routes returned 200 with valid MIME on $LiveUrl"
        }
      }
    }
  }
} else {
  Add-GateResult 'Vercel Prod Deploy' 'SKIP' 'Pass -Deploy to run vercel --prod --yes'
  Add-GateResult 'Live Smoke & MIME'  'SKIP' 'Pass -Deploy or -RunLiveSmokeOnly to verify live site'
}

Write-Host "`n=== Release Gate Summary ===" -ForegroundColor Cyan
$GateResults | Format-Table -AutoSize

if ($OverallFailed) {
  Write-Host "RELEASE GATE FAILED." -ForegroundColor Red
  exit 1
}
Write-Host "RELEASE GATE PASSED." -ForegroundColor Green
exit 0