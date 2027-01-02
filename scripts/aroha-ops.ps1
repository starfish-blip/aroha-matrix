param(
  [Parameter(Position = 0)]
  [ValidateSet("audit", "vercel-logs", "fix-route", "prune")]
  [string]$Command = "audit",
  [string]$Route = "",
  [string]$Since = "2h",
  [switch]$Apply,
  [switch]$Headed
)

$ErrorActionPreference = "Continue"
$repoRoot = "C:\dev\aroha\aroha-matrix"
Set-Location $repoRoot
$utf8NoBom = New-Object System.Text.UTF8Encoding($false)

function Parse-VercelJsonLines {
  param([object[]]$Lines)
  $items = @()
  foreach ($line in $Lines) {
    $trim = ([string]$line).Trim()
    if (-not $trim.StartsWith("{")) { continue }
    try {
      $obj = $trim | ConvertFrom-Json
      if ($null -ne $obj.data) { $items += $obj.data }
      elseif ($null -eq $obj.recordsReturned) { $items += $obj }
    } catch {}
  }
  return $items
}

switch ($Command) {
  "audit" {
    New-Item -ItemType Directory -Path .\logs -Force | Out-Null
    $outPath = Join-Path $repoRoot "logs\aroha-ops-audit.txt"
    $sb = New-Object System.Text.StringBuilder

    function Add-Block {
      param([string]$Title, [scriptblock]$Action)
      Write-Host "`n==================== $Title ====================" -ForegroundColor Cyan
      [void]$sb.AppendLine("==================== $Title ====================")
      $res = & $Action 2>&1 | Out-String
      Write-Host $res.TrimEnd()
      [void]$sb.AppendLine($res.TrimEnd())
      [void]$sb.AppendLine("")
    }

    Add-Block "PM2 & LOCAL PORTS (3013, 8080, 8000, 8765)" {
      pm2 list
      foreach ($p in @(3013, 8080, 8000, 8765)) {
        $c = Get-NetTCPConnection -LocalPort $p -State Listen -ErrorAction SilentlyContinue
        if ($c) { "PORT $p : LISTENING (PID $(($c | Select-Object -ExpandProperty OwningProcess -Unique) -join ','))" }
        else { "PORT $p : NOT LISTENING" }
      }
    }

    Add-Block "48-BYTE STD140 UBO CHECK" {
      if (Test-Path .\scripts\verify-std140-ubo48.mjs) { node .\scripts\verify-std140-ubo48.mjs }
      else { "MISSING: scripts\verify-std140-ubo48.mjs" }
    }

    Add-Block "FASTAPI CORS SPEC (/api/midi-note)" {
      if (Test-Path .\tests\api_midi_note_cors.spec.mjs) {
        npx playwright test tests/api_midi_note_cors.spec.mjs --reporter=list
      } else { "MISSING: tests\api_midi_note_cors.spec.mjs" }
    }

    Add-Block "GATE 3 WEBGL2 SPEC (PORT 8080)" {
      if (Test-Path .\tests\chladni_live_webgl2.spec.mjs) {
        $pwArgs = @("playwright", "test", "tests/chladni_live_webgl2.spec.mjs", "--reporter=list")
        if ($Headed) { $pwArgs += "--headed" }
        & npx @pwArgs
      } else { "MISSING: tests\chladni_live_webgl2.spec.mjs" }
    }

    $txt = $sb.ToString()
    [System.IO.File]::WriteAllText($outPath, $txt, $utf8NoBom)
    Set-Clipboard -Value $txt
    Write-Host "`nSaved $outPath and copied to clipboard." -ForegroundColor Green
  }

  "vercel-logs" {
    Write-Host "=== CDN 404 / 5XX REQUESTS (production, last $Since) ===" -ForegroundColor Cyan
    $reqLines = & vercel logs requests --environment production --query "httpStatus:404 OR (httpStatus >= 500 AND httpStatus < 600)" --since $Since --limit 200 --json --records-only 2>&1
    $reqExit = $LASTEXITCODE
    $reqRecs = Parse-VercelJsonLines -Lines $reqLines
    if ($reqExit -ne 0) {
      Write-Host "[WARN] vercel logs requests exited $reqExit." -ForegroundColor Yellow
      $reqLines | Select-Object -First 8 | ForEach-Object { Write-Host "  $_" }
    } elseif ($reqRecs.Count -eq 0) {
      Write-Host "[PASS] Zero 404/5xx production requests in last $Since." -ForegroundColor Green
    } else {
      $reqRecs |
        Group-Object { "$($_.httpStatus) $(if ($_.requestPath) { $_.requestPath } else { $_.path })" } |
        Sort-Object Count -Descending |
        Select-Object Count, Name |
        Format-Table -AutoSize
    }

    Write-Host "`n=== RUNTIME ERROR / FATAL LOGS (production, last $Since) ===" -ForegroundColor Cyan
    $rtLines = & vercel logs runtime --environment production --query "level:error OR level:fatal" --since $Since --limit 200 --json --records-only 2>&1
    $rtExit = $LASTEXITCODE
    $rtRecs = Parse-VercelJsonLines -Lines $rtLines
    if ($rtExit -ne 0) {
      Write-Host "[WARN] vercel logs runtime exited $rtExit." -ForegroundColor Yellow
      $rtLines | Select-Object -First 8 | ForEach-Object { Write-Host "  $_" }
    } elseif ($rtRecs.Count -eq 0) {
      Write-Host "[PASS] Zero production runtime error/fatal entries in last $Since." -ForegroundColor Green
    } else {
      $rtRecs |
        Select-Object @{N="Time";E={ if ($_.timestamp) { $_.timestamp } else { $_.time } }},
                      @{N="Level";E={ $_.level }},
                      @{N="Status";E={ $_.statusCode }},
                      @{N="Path";E={ $_.requestPath }},
                      @{N="Message";E={ ($_.message -replace "\s+", " ") }} |
        Format-Table -AutoSize
    }
  }

  "fix-route" {
    if (-not $Route) {
      Write-Host "Usage: .\scripts\aroha-ops.ps1 fix-route -Route '/path/to/file.html' [-Apply]" -ForegroundColor Yellow
      exit 1
    }
    $normRoute = "/" + $Route.TrimStart("/")
    $relDisk = $normRoute.TrimStart("/").Replace("/", "\")
    $pubFile = Join-Path $repoRoot (Join-Path "public" $relDisk)
    $rootFile = Join-Path $repoRoot $relDisk

    Write-Host "Route      : $normRoute" -ForegroundColor Cyan
    Write-Host "In public\ : $(Test-Path $pubFile) ($pubFile)"
    Write-Host "In root    : $(Test-Path $rootFile) ($rootFile)"

    if (Test-Path .\server.cjs) {
      Write-Host "`n-- Matching routes in server.cjs:" -ForegroundColor Yellow
      $esc = [regex]::Escape($normRoute)
      $hits = Select-String -Path .\server.cjs -Pattern "$esc|express\.static"
      if ($hits) { $hits } else { Write-Host "  (no direct route mention in server.cjs)" }
    }

    if (-not (Test-Path $pubFile)) {
      Write-Host "`nBLOCKED: Target does not exist under public\. A vercel.json rewrite to /public$normRoute would still 404." -ForegroundColor Red
      exit 2
    }

    $vercelPath = Join-Path $repoRoot "vercel.json"
    $raw = if (Test-Path $vercelPath) { [System.IO.File]::ReadAllText($vercelPath) } else { "{}`n" }
    $cfg = $raw | ConvertFrom-Json

    if ($cfg.outputDirectory -eq "public") {
      Write-Host "`n[INFO] outputDirectory is already 'public'; no /public prefix rewrite needed." -ForegroundColor Yellow
      exit 0
    }

    $rewrites = @()
    if ($null -ne $cfg.rewrites) { $rewrites = @($cfg.rewrites) }
    $exists = $rewrites | Where-Object { $_.source -eq $normRoute }
    if ($exists) {
      Write-Host "`nALREADY_MAPPED: vercel.json already rewrites $normRoute -> $($exists.destination)" -ForegroundColor Green
      exit 0
    }

    $newRule = [PSCustomObject]@{
      source      = $normRoute
      destination = "/public$normRoute"
    }

    $inserted = $false
    $nextRewrites = @()
    foreach ($r in $rewrites) {
      if (-not $inserted -and ($r.source -match '^/(\(\.\*\)|:path\*|\(\(\?!api\).*\))$')) {
        $nextRewrites += $newRule
        $inserted = $true
      }
      $nextRewrites += $r
    }
    if (-not $inserted) { $nextRewrites += $newRule }

    if ($null -eq $cfg.PSObject.Properties["rewrites"]) {
      $cfg | Add-Member -NotePropertyName rewrites -NotePropertyValue $nextRewrites
    } else {
      $cfg.rewrites = $nextRewrites
    }

    $jsonOut = ($cfg | ConvertTo-Json -Depth 10) + "`n"
    Write-Host "`nProposed rewrite: $normRoute -> /public$normRoute" -ForegroundColor Yellow

    if (-not $Apply) {
      Write-Host "[DRY RUN] Re-run with -Apply to back up vercel.json to archive\backups\ and write." -ForegroundColor Yellow
      exit 0
    }

    New-Item -ItemType Directory -Path .\archive\backups -Force | Out-Null
    $ts = Get-Date -Format "yyyyMMdd-HHmmss"
    if (Test-Path $vercelPath) {
      Copy-Item -Path $vercelPath -Destination (Join-Path $repoRoot "archive\backups\vercel.json.$ts.bak") -Force
    }
    [System.IO.File]::WriteAllText($vercelPath, $jsonOut, $utf8NoBom)
    Write-Host "Updated vercel.json. Deploy and verify with:" -ForegroundColor Green
    Write-Host "  vercel --prod --yes; curl.exe -sS -I https://starmaps13.com$normRoute"
  }

  "prune" {
    $redundant = @(
      "Audit-PortParity8080vs3013.ps1",
      "Audit-RootPublicParity.ps1",
      "Audit-VercelLogs66.ps1",
      "Debug-Gate3WebGL2.ps1",
      "Fix-LivingStateRuntimeAny.ps1",
      "Inspect-Gate3Trace.ps1",
      "Invoke-ArohaAllThreeAudit.ps1",
      "Invoke-ArohaAutoFix.ps1",
      "Invoke-PreDeployAndLiveSmoke.ps1",
      "Invoke-ReleaseAndRollback.ps1",
      "Patch-FastApiMidiCors.ps1",
      "Patch-Gate3SpecUrl.ps1",
      "Patch-LivingStateRuntimeEsm.ps1",
      "Patch-VercelPublicRewrites.mjs",
      "Patch-WsRelayPort.ps1",
      "Repair-FastApiPm2.ps1",
      "Run-ArohaRecoveryAll.ps1",
      "_probe_webgl2_8080.mjs",
      "merge-ecosystem-from-git.mjs",
      "wire-package-audit-scripts.mjs",
      "wire-package-all-scripts.mjs"
    )

    $present = $redundant | Where-Object { Test-Path (Join-Path $repoRoot "scripts\$_") }
    Write-Host "=== REDUNDANT WRAPPERS FOUND ($($present.Count)) ===" -ForegroundColor Cyan
    if ($present.Count -eq 0) {
      Write-Host "Already clean." -ForegroundColor Green
    } else {
      $present | ForEach-Object { Write-Host "  - scripts\$_" -ForegroundColor Yellow }
    }

    Write-Host "`n=== CORE SCRIPTS KEPT IN scripts\ ===" -ForegroundColor Cyan
    Get-ChildItem -Path .\scripts -File | Where-Object { $redundant -notcontains $_.Name } |
      Select-Object -ExpandProperty Name | ForEach-Object { Write-Host "  + scripts\$_" -ForegroundColor Green }

    if (-not $Apply) {
      Write-Host "`n[DRY RUN] Re-run with -Apply to archive redundant scripts and slim package.json." -ForegroundColor Yellow
      exit 0
    }

    New-Item -ItemType Directory -Path .\archive\backups\scripts -Force | Out-Null
    foreach ($name in $present) {
      $src = Join-Path $repoRoot "scripts\$name"
      Copy-Item -Path $src -Destination (Join-Path $repoRoot "archive\backups\scripts\$name") -Force
      $isTracked = (& git ls-files "scripts/$name" 2>$null)
      if ($isTracked) {
        git rm -f "scripts/$name" | Out-Null
      } else {
        Remove-Item -Path $src -Force
      }
      Write-Host "Archived & removed scripts\$name" -ForegroundColor Green
    }

    $slimLines = @(
      'const fs = require("node:fs");'
      'const path = require("node:path");'
      'const pkgPath = path.join(process.cwd(), "package.json");'
      'const raw = fs.readFileSync(pkgPath, "utf8");'
      'const pkg = JSON.parse(raw);'
      'pkg.scripts = pkg.scripts || {};'
      'const removeKeys = ["audit:all-three","audit:parity","audit:root-public","debug:gate3","repair:fastapi","vercel:check-rewrites","release:check"];'
      'for (const k of removeKeys) delete pkg.scripts[k];'
      'pkg.scripts["ops:audit"] = "powershell -NoProfile -ExecutionPolicy Bypass -File scripts/aroha-ops.ps1 audit";'
      'pkg.scripts["ops:vercel-logs"] = "powershell -NoProfile -ExecutionPolicy Bypass -File scripts/aroha-ops.ps1 vercel-logs";'
      'pkg.scripts["ops:ubo48"] = "node scripts/verify-std140-ubo48.mjs";'
      'pkg.scripts["ops:cors"] = "playwright test tests/api_midi_note_cors.spec.mjs --reporter=list";'
      'pkg.scripts["ops:gate3"] = "playwright test tests/chladni_live_webgl2.spec.mjs --reporter=list";'
      'pkg.scripts["ops:smoke"] = "node scripts/smoke-live-starmaps13.mjs";'
      'const indentMatch = raw.match(/\n([ \t]+)"/);'
      'const indent = indentMatch ? indentMatch[1] : "  ";'
      'const eol = raw.includes("\r\n") ? "\r\n" : "\n";'
      'fs.writeFileSync(pkgPath, JSON.stringify(pkg, null, indent).replace(/\n/g, eol) + eol, "utf8");'
      'console.log("Updated package.json to clean ops:* scripts.");'
    )
    $tmpJs = Join-Path $env:TEMP "aroha-slim-pkg.cjs"
    [System.IO.File]::WriteAllText($tmpJs, ($slimLines -join "`n") + "`n", $utf8NoBom)
    try {
      node $tmpJs
    } finally {
      Remove-Item -Path $tmpJs -Force -ErrorAction SilentlyContinue
    }
    Write-Host "`nPrune complete. Review 'git status -sb' before committing." -ForegroundColor Green
  }
}