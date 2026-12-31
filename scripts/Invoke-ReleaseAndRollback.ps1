param(
  [string]$CommitMessage = "",
  [switch]$Deploy
)

$ErrorActionPreference = "Continue"
$repoRoot = "C:\dev\aroha\aroha-matrix"
Set-Location $repoRoot

Write-Host "=== [1] PRE-FLIGHT LOCAL GATES ===" -ForegroundColor Cyan
& .\scripts\Invoke-ArohaAllThreeAudit.ps1
$auditExit = $LASTEXITCODE
node .\scripts\verify-std140-ubo48.mjs
$uboExit = $LASTEXITCODE
& .\scripts\Audit-RootPublicParity.ps1
$parityExit = $LASTEXITCODE

if (($auditExit -ne 0) -or ($uboExit -ne 0) -or ($parityExit -ne 0)) {
  Write-Host "`nPRE-FLIGHT BLOCKED: audit=$auditExit ubo48=$uboExit parity=$parityExit" -ForegroundColor Red
  Write-Host "Fix local gates before committing or deploying." -ForegroundColor Yellow
  exit 1
}

$branch = (git rev-parse --abbrev-ref HEAD).Trim()
$prevCommit = (git rev-parse --short HEAD).Trim()
Write-Host "`n=== [2] GIT & VERCEL SNAPSHOT BEFORE RELEASE ===" -ForegroundColor Cyan
Write-Host "Current branch : $branch"
Write-Host "Current HEAD   : $prevCommit"
git status -sb

Write-Host "`nRecent Vercel production deployments (save the top Ready URL for instant rollback):" -ForegroundColor Yellow
vercel ls --prod 2>&1 | Select-Object -First 15

if (-not $Deploy) {
  Write-Host "`n[DRY RUN] Local gates passed. To commit, push, deploy, and smoke-test live, re-run with:" -ForegroundColor Green
  Write-Host "  .\scripts\Invoke-ReleaseAndRollback.ps1 -Deploy -CommitMessage `"chore: verify gate 3 webgl2, esm exports, and fastapi midi cors`""
  exit 0
}

if (-not $CommitMessage) {
  $CommitMessage = "chore: verify gate 3 webgl2, LivingStateRuntime ESM, and FastAPI CORS"
}

Write-Host "`n=== [3] COMMIT & PUSH ===" -ForegroundColor Cyan
git add .gitignore ecosystem.config.cjs package.json scripts/ tests/
if (Test-Path ".\public\js\LivingStateRuntime.js") { git add .\public\js\LivingStateRuntime.js }
git status -sb

$staged = git diff --cached --name-only
if ($staged) {
  git commit -m $CommitMessage
  if ($LASTEXITCODE -ne 0) {
    Write-Host "git commit failed." -ForegroundColor Red
    exit 2
  }
  $newCommit = (git rev-parse --short HEAD).Trim()
  git push origin $branch
  if ($LASTEXITCODE -ne 0) {
    Write-Host "git push failed. Resolve before deploying." -ForegroundColor Red
    exit 3
  }
} else {
  $newCommit = $prevCommit
  Write-Host "No staged changes to commit; deploying current HEAD ($newCommit)." -ForegroundColor Yellow
}

Write-Host "`n=== [4] VERCEL PRODUCTION DEPLOY ===" -ForegroundColor Cyan
vercel --prod --yes
if ($LASTEXITCODE -ne 0) {
  Write-Host "vercel --prod --yes failed." -ForegroundColor Red
  exit 4
}

Write-Host "`n=== [5] LIVE SMOKE VERIFICATION (starmaps13.com) ===" -ForegroundColor Cyan
$liveFailed = $false
if (Test-Path ".\scripts\smoke-live-starmaps13.mjs") {
  node .\scripts\smoke-live-starmaps13.mjs
  if ($LASTEXITCODE -ne 0) { $liveFailed = $true }
}

$liveUrls = @(
  "https://starmaps13.com/",
  "https://starmaps13.com/checkin.html",
  "https://starmaps13.com/chladni_emergent_stage.html",
  "https://starmaps13.com/phonetic_emergent_wheels.html",
  "https://starmaps13.com/js/aroha-emergent-engine.js",
  "https://starmaps13.com/js/LivingStateRuntime.js",
  "https://starmaps13.com/sw.js"
)
foreach ($u in $liveUrls) {
  $statusLine = (& curl.exe -sS -I --max-time 8 $u 2>&1 | Select-String -Pattern "^HTTP/" | Select-Object -First 1)
  $statusText = if ($statusLine) { $statusLine.ToString().Trim() } else { "NO_RESPONSE" }
  $ok = $statusText -match "\s(200|301|302|308)\b"
  Write-Host ("{0} -> {1}" -f $u, $statusText) -ForegroundColor $(if ($ok) { "Green" } else { "Red" })
  if (-not $ok) { $liveFailed = $true }
}

if ($liveFailed) {
  Write-Host "`n!!! LIVE ROUTE FAILURE DETECTED (404/500) — IMMEDIATE ROLLBACK COMMANDS !!!" -ForegroundColor Red
  Write-Host "1) Instant Vercel production rollback (fastest, zero rebuild):" -ForegroundColor Yellow
  Write-Host "   vercel rollback <previous-ready-deployment-url-from-step-2> --yes"
  Write-Host "2) Revert Git commit cleanly if code needs backing out:" -ForegroundColor Yellow
  Write-Host "   git revert --no-edit $newCommit; git push origin $branch"
  Write-Host "3) Re-verify live routes after rollback:" -ForegroundColor Yellow
  Write-Host "   node .\scripts\smoke-live-starmaps13.mjs"
  exit 5
}

Write-Host "`nRELEASE VERIFIED: Commit $newCommit live and passing smoke checks on starmaps13.com." -ForegroundColor Green
exit 0