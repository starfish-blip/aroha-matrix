param(
  [string]$RepoRoot = 'C:\dev\aroha\aroha-matrix',
  [switch]$Apply,
  [switch]$AllowDirty,
  [switch]$ForcePublicPrefix
)

$ErrorActionPreference = 'Stop'
if (-not (Test-Path $RepoRoot)) { throw "Repo not found at $RepoRoot" }
Set-Location $RepoRoot

$VercelPath = Join-Path $RepoRoot 'vercel.json'
if (-not (Test-Path $VercelPath)) { throw "vercel.json not found at $VercelPath" }

$StrictUtf8 = New-Object System.Text.UTF8Encoding($false, $true)
$Utf8NoBom  = New-Object System.Text.UTF8Encoding($false)

function Test-NoBomUtf8 {
  param([string]$Path)
  $b = [System.IO.File]::ReadAllBytes($Path)
  $bom8  = ($b.Length -ge 3 -and $b[0] -eq 0xEF -and $b[1] -eq 0xBB -and $b[2] -eq 0xBF)
  $bom16 = ($b.Length -ge 2 -and (($b[0] -eq 0xFF -and $b[1] -eq 0xFE) -or ($b[0] -eq 0xFE -and $b[1] -eq 0xFF)))
  $valid = $true
  try { [void]$StrictUtf8.GetString($b) } catch { $valid = $false }
  return [PSCustomObject]@{
    Bytes     = $b.Length
    HasBom    = ($bom8 -or $bom16)
    ValidUtf8 = $valid
  }
}

$nodeCmd = Get-Command node -ErrorAction SilentlyContinue | Select-Object -First 1
if (-not $nodeCmd) { throw "node executable not found on PATH." }

Write-Host "=== [1/3] Inspecting vercel.json Encoding & Local Public Targets ===" -ForegroundColor Cyan
$encBefore = Test-NoBomUtf8 -Path $VercelPath
Write-Host ("vercel.json: {0} bytes | BOM={1} | UTF8={2}" -f $encBefore.Bytes, $encBefore.HasBom, $encBefore.ValidUtf8) -ForegroundColor $(if ($encBefore.HasBom -or -not $encBefore.ValidUtf8) { 'Yellow' } else { 'Green' })

$localChecks = @(
  'public\aroha_journey.html',
  'public\aroha_sound_object.html',
  'public\js\aroha-hopf-engine.js',
  'public\js\aroha-sound-object-engine.js',
  'public\js\aroha-tinylev-serial.js'
)
$missingLocal = New-Object System.Collections.Generic.List[string]
foreach ($rel in $localChecks) {
  $full = Join-Path $RepoRoot $rel
  if (Test-Path $full) {
    Write-Host ("  PASS local file: {0}" -f $rel) -ForegroundColor Green
  } else {
    Write-Host ("  MISSING local file: {0}" -f $rel) -ForegroundColor Yellow
    $missingLocal.Add($rel)
  }
}

# Temp Node.js JSON inspector/patcher (avoids PS 5.1 ConvertTo-Json bugs)
$TempJs  = Join-Path $env:TEMP ("aroha-vercel-patch-{0}.cjs" -f $PID)
$TempOut = Join-Path $env:TEMP ("aroha-vercel-out-{0}.json" -f $PID)

$JsLines = @(
  'const fs = require("fs");',
  'const vercelPath = process.argv[2];',
  'const mode = process.argv[3];',
  'const forcePrefix = process.argv[4] === "1";',
  'const outPath = process.argv[5] || "";',
  '',
  'const raw = fs.readFileSync(vercelPath, "utf8");',
  'const cfg = JSON.parse(raw);',
  '',
  'const topKeys = Object.keys(cfg);',
  'const outDir = typeof cfg.outputDirectory === "string" ? cfg.outputDirectory.trim() : "";',
  'const isPublicOutDir = /^\.?\/?public\/?$/.test(outDir);',
  'const hasRoutes = Array.isArray(cfg.routes) && cfg.routes.length > 0;',
  'const hasRewrites = Array.isArray(cfg.rewrites);',
  '',
  'if (hasRoutes && !hasRewrites) {',
  '  console.log(JSON.stringify({',
  '    status: "BLOCKED_ROUTES_SCHEMA",',
  '    topKeys, outDir,',
  '    message: "vercel.json uses legacy routes array; Vercel forbids mixing routes and rewrites. Add route entries manually or migrate to rewrites."',
  '  }, null, 2));',
  '  process.exit(0);',
  '}',
  '',
  'if (isPublicOutDir && !forcePrefix) {',
  '  console.log(JSON.stringify({',
  '    status: "BLOCKED_PUBLIC_OUTDIR",',
  '    topKeys, outDir,',
  '    message: "outputDirectory is already public; inserting /public/... rewrites can double-prefix paths. Pass -ForcePublicPrefix only if required."',
  '  }, null, 2));',
  '  process.exit(0);',
  '}',
  '',
  'const rewrites = hasRewrites ? cfg.rewrites.slice() : [];',
  '',
  'function isCatchAll(rule) {',
  '  if (!rule || typeof rule.source !== "string") return false;',
  '  const s = rule.source.trim();',
  '  const d = typeof rule.destination === "string" ? rule.destination.trim() : "";',
  '  if (s === "/(.*)" || s === "/(.*)/?" || s === "/*" || s === "/:path*" || s === "/:match*" || s === "/:slug*") return true;',
  '  if (/^\/\(\(\?!/.test(s)) return true;',
  '  if ((s.includes("(.*)") || s.includes(".*") || /\/:[A-Za-z0-9_]+\*/.test(s)) && /index\.html$/i.test(d)) return true;',
  '  return false;',
  '}',
  '',
  'const firstCatchAllIdx = rewrites.findIndex(isCatchAll);',
  '',
  'const desired = [',
  '  {',
  '    key: "aroha_journey",',
  '    rule: { source: "/aroha_journey.html", destination: "/public/aroha_journey.html" },',
  '    matches: (r) => Boolean(r && r.source === "/aroha_journey.html" && /aroha_journey\.html$/.test(String(r.destination || "")))',
  '  },',
  '  {',
  '    key: "aroha_sound_object",',
  '    rule: { source: "/aroha_sound_object.html", destination: "/public/aroha_sound_object.html" },',
  '    matches: (r) => Boolean(r && r.source === "/aroha_sound_object.html" && /aroha_sound_object\.html$/.test(String(r.destination || "")))',
  '  },',
  '  {',
  '    key: "js_wildcard",',
  '    rule: { source: "/js/:file*", destination: "/public/js/:file*" },',
  '    matches: (r) => {',
  '      if (!r || typeof r.source !== "string" || typeof r.destination !== "string") return false;',
  '      const srcOk = /^\/js\/(:[A-Za-z0-9_]+\*|\(\.\*\))$/.test(r.source.trim());',
  '      const dstOk = /^\/public\/js\/(:[A-Za-z0-9_]+\*|\$1)$/.test(r.destination.trim());',
  '      return srcOk && dstOk;',
  '    }',
  '  }',
  '];',
  '',
  'const toInsert = [];',
  'const toMove = [];',
  'const alreadyOk = [];',
  'const removeIndices = new Set();',
  '',
  'for (const item of desired) {',
  '  const idx = rewrites.findIndex(item.matches);',
  '  if (idx === -1) {',
  '    toInsert.push(item.rule);',
  '  } else if (firstCatchAllIdx !== -1 && idx > firstCatchAllIdx) {',
  '    toMove.push({ fromIndex: idx, rule: rewrites[idx] });',
  '    removeIndices.add(idx);',
  '  } else {',
  '    alreadyOk.push({ index: idx, rule: rewrites[idx] });',
  '  }',
  '}',
  '',
  'const filtered = rewrites.filter((_, i) => !removeIndices.has(i));',
  'const newCatchAllIdx = filtered.findIndex(isCatchAll);',
  'const insertAt = newCatchAllIdx === -1 ? filtered.length : newCatchAllIdx;',
  'const rulesToPlace = toMove.map((m) => m.rule).concat(toInsert);',
  'const updatedRewrites = filtered.slice(0, insertAt).concat(rulesToPlace, filtered.slice(insertAt));',
  'const changed = rulesToPlace.length > 0;',
  '',
  'if (mode === "apply" && changed && outPath) {',
  '  const nextCfg = Object.assign({}, cfg, { rewrites: updatedRewrites });',
  '  fs.writeFileSync(outPath, JSON.stringify(nextCfg, null, 2) + "\n", "utf8");',
  '}',
  '',
  'console.log(JSON.stringify({',
  '  status: changed ? "CHANGES_PLANNED" : "UP_TO_DATE",',
  '  topKeys,',
  '  outDir,',
  '  existingRewriteCount: rewrites.length,',
  '  firstCatchAllIdx,',
  '  firstCatchAllRule: firstCatchAllIdx === -1 ? null : rewrites[firstCatchAllIdx],',
  '  insertAt,',
  '  alreadyOk,',
  '  toMove,',
  '  toInsert,',
  '  updatedRewrites',
  '}, null, 2));'
)

try {
  [System.IO.File]::WriteAllText($TempJs, ($JsLines -join "`n"), $Utf8NoBom)

  $modeArg  = if ($Apply) { 'apply' } else { 'inspect' }
  $forceArg = if ($ForcePublicPrefix) { '1' } else { '0' }

  Write-Host "`n=== [2/3] Analyzing vercel.json Rewrite Order ===" -ForegroundColor Cyan
  $rawReport = & $nodeCmd.Source $TempJs $VercelPath $modeArg $forceArg $TempOut 2>&1
  if ($LASTEXITCODE -ne 0) {
    throw ("Failed to parse vercel.json:`n{0}" -f ($rawReport -join "`n"))
  }

  $report = ($rawReport -join "`n") | ConvertFrom-Json
  Write-Host ("Status:          {0}" -f $report.status) -ForegroundColor Cyan
  Write-Host ("Top-level keys:  {0}" -f ($report.topKeys -join ', '))
  Write-Host ("outputDirectory: '{0}'" -f $report.outDir)

  if ($report.status -like 'BLOCKED_*') {
    Write-Host ("BLOCKED: {0}" -f $report.message) -ForegroundColor Yellow
    exit 2
  }

  Write-Host ("Existing rewrites: {0} | First catch-all index: {1}" -f $report.existingRewriteCount, $report.firstCatchAllIdx)
  if ($report.firstCatchAllRule) {
    Write-Host ("  Catch-all rule: {0} -> {1}" -f $report.firstCatchAllRule.source, $report.firstCatchAllRule.destination) -ForegroundColor DarkGray
  }

  Write-Host "`nAlready valid ahead of catch-all:" -ForegroundColor Green
  if ($report.alreadyOk.Count -eq 0) { Write-Host "  (none)" -ForegroundColor DarkGray }
  foreach ($ok in $report.alreadyOk) {
    Write-Host ("  [{0}] {1} -> {2}" -f $ok.index, $ok.rule.source, $ok.rule.destination) -ForegroundColor Green
  }

  Write-Host "`nPlanned moves (currently behind catch-all):" -ForegroundColor Yellow
  if ($report.toMove.Count -eq 0) { Write-Host "  (none)" -ForegroundColor DarkGray }
  foreach ($mv in $report.toMove) {
    Write-Host ("  from [{0}] -> [{1}]: {2} -> {3}" -f $mv.fromIndex, $report.insertAt, $mv.rule.source, $mv.rule.destination) -ForegroundColor Yellow
  }

  Write-Host "`nPlanned insertions (at index $($report.insertAt)):" -ForegroundColor Yellow
  if ($report.toInsert.Count -eq 0) { Write-Host "  (none)" -ForegroundColor DarkGray }
  foreach ($ins in $report.toInsert) {
    Write-Host ("  + {0} -> {1}" -f $ins.source, $ins.destination) -ForegroundColor Yellow
  }

  Write-Host "`nResulting rewrites order preview:" -ForegroundColor Cyan
  for ($i = 0; $i -lt $report.updatedRewrites.Count; $i++) {
    $r = $report.updatedRewrites[$i]
    Write-Host ("  [{0}] {1} -> {2}" -f $i, $r.source, $r.destination)
  }

  if ($report.status -eq 'UP_TO_DATE') {
    Write-Host "`nUP TO DATE: All required rewrites are already present ahead of any catch-all." -ForegroundColor Green
    exit 0
  }

  if (-not $Apply) {
    Write-Host "`nDRY-RUN COMPLETE. vercel.json was NOT modified." -ForegroundColor Yellow
    Write-Host "Re-run with -Apply to write these rewrites cleanly." -ForegroundColor Yellow
    exit 0
  }

  # --- APPLY PHASE ---
  Write-Host "`n=== [3/3] Applying Guarded Patch to vercel.json ===" -ForegroundColor Cyan
  if ($missingLocal.Count -gt 0) {
    Write-Host ("WARN: Local target files missing under .\public: {0}" -f ($missingLocal -join ', ')) -ForegroundColor Yellow
  }

  $gitCmd = Get-Command git -ErrorAction SilentlyContinue | Select-Object -First 1
  if ($gitCmd -and -not $AllowDirty) {
    $dirty = & $gitCmd.Source status --porcelain -- vercel.json 2>$null
    if ($dirty) {
      throw ("Refusing to patch dirty vercel.json ({0}). Commit/stash first or pass -AllowDirty." -f ($dirty -join '; '))
    }
  }

  if (-not (Test-Path $TempOut)) {
    throw "Expected patched output file not generated at $TempOut"
  }

  $backupDir  = Join-Path $env:TEMP ("aroha-vercel-backup-" + (Get-Date -Format 'yyyyMMdd-HHmmss'))
  New-Item -ItemType Directory -Force -Path $backupDir | Out-Null
  $backupFile = Join-Path $backupDir 'vercel.json'
  Copy-Item -Path $VercelPath -Destination $backupFile -Force
  Write-Host ("Backup saved to: {0}" -f $backupFile) -ForegroundColor DarkGray

  try {
    $nextText = [System.IO.File]::ReadAllText($TempOut, $StrictUtf8)
    [System.IO.File]::WriteAllText($VercelPath, $nextText, $Utf8NoBom)

    # Validate written JSON + BOM-free UTF-8
    $encAfter = Test-NoBomUtf8 -Path $VercelPath
    if ($encAfter.HasBom -or -not $encAfter.ValidUtf8) {
      throw "Post-write encoding check failed (BOM=$($encAfter.HasBom), UTF8=$($encAfter.ValidUtf8))."
    }
    $verifyJson = & $nodeCmd.Source -e "JSON.parse(require('fs').readFileSync(process.argv[1],'utf8'));" $VercelPath 2>&1
    if ($LASTEXITCODE -ne 0) {
      throw ("Post-write JSON parse failed: {0}" -f ($verifyJson -join "`n"))
    }
    Write-Host ("PASS: Patched vercel.json ({0} bytes, UTF-8 no-BOM, valid JSON)." -f $encAfter.Bytes) -ForegroundColor Green
  } catch {
    Copy-Item -Path $backupFile -Destination $VercelPath -Force
    throw ("Rolled back vercel.json from backup after error: {0}" -f $_.Exception.Message)
  }

  if ($gitCmd) {
    Write-Host "`n=== git diff -- vercel.json ===" -ForegroundColor Cyan
    & $gitCmd.Source diff -- vercel.json
  }
} finally {
  if (Test-Path $TempJs)  { Remove-Item $TempJs  -Force -ErrorAction SilentlyContinue }
  if (Test-Path $TempOut) { Remove-Item $TempOut -Force -ErrorAction SilentlyContinue }
}