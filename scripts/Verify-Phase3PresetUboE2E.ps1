$ErrorActionPreference = "Stop"
Set-Location "C:\dev\aroha\aroha-matrix"
$utf8 = New-Object System.Text.UTF8Encoding($false)
$ts = Get-Date -Format "yyyyMMdd_HHmmss"
New-Item -ItemType Directory -Path "logs","backups" -Force | Out-Null
pm2 restart aroha-matrix --update-env
Start-Sleep -Seconds 2
$ok = $false
for ($i = 1; $i -le 15; $i++) { try { Invoke-RestMethod "http://127.0.0.1:3013/health" -TimeoutSec 2 | Out-Null; $ok = $true; break } catch { Start-Sleep -Milliseconds 700 } }
if (-not $ok) { throw "Gateway :3013 did not respond on /health" }
$spec = "tests\chladni_ubo_e2e.spec.mjs"
$txt = [IO.File]::ReadAllText((Resolve-Path $spec), [Text.Encoding]::UTF8)
if ($txt -notmatch "phase3_preset\.json") { Copy-Item $spec "backups\chladni_ubo_e2e.spec.mjs.$ts.bak" -Force; $add = 'test("loads phase3_preset.json into 48-byte std140 UBO", async ({ page }) => { await page.goto("http://127.0.0.1:3013/chladni_live.html", { waitUntil: "networkidle" }); const s = await page.evaluate(async () => { if (window.arohaApplyPhase3PresetToUbo) await window.arohaApplyPhase3PresetToUbo(); const f = window.__arohaTelemetryUboF32; return { ok: !!window.__arohaPhase3Preset, bytes: f ? f.byteLength : 0, slots: f ? Array.from(f.subarray(0, 12)) : [] }; }); expect(s.ok).toBeTruthy(); expect(s.bytes).toBe(48); expect(s.slots[3]).toBe(33); });'; [IO.File]::WriteAllText((Resolve-Path $spec), ($txt.TrimEnd() + "`n`n" + $add + "`n"), $utf8) }
$log = "logs\chladni_ubo_e2e_$ts.log"
$out = & npx playwright test "tests/chladni_ubo_e2e.spec.mjs" --reporter=list 2>&1 | Out-String
[IO.File]::WriteAllText((Join-Path (Get-Location) $log), $out, $utf8)
Write-Host $out
if ($LASTEXITCODE -ne 0) { throw "Playwright failed (see $log)" }
Write-Host "[+] E2E UBO verification PASSED." -ForegroundColor Green