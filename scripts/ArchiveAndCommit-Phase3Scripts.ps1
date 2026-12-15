$ErrorActionPreference = "Stop"
Set-Location "C:\dev\aroha\aroha-matrix"
$utf8 = New-Object System.Text.UTF8Encoding($false)
$giPath = Join-Path (Get-Location) ".gitignore"
$gi = if (Test-Path $giPath) { [IO.File]::ReadAllText($giPath, [Text.Encoding]::UTF8) } else { "" }
if ($gi -notmatch "scripts/archive/") { [IO.File]::WriteAllText($giPath, ($gi.TrimEnd() + "`nscripts/archive/`n"), $utf8); Write-Host "[+] Added scripts/archive/ to .gitignore." -ForegroundColor Green }
$archDir = "scripts\archive"
New-Item -ItemType Directory -Path $archDir -Force | Out-Null
$keep = @("Save-Phase3Preset.ps1","Validate-Phase3Preset.ps1","Wire-Phase3PresetIntoUbo.ps1","Verify-Phase3PresetUboE2E.ps1","Run-ArohaV35Pipeline.ps1","Verify-ArohaV35Chain.ps1","Organize-ArohaScripts.ps1","ArchiveAndCommit-Phase3Scripts.ps1","Invoke-ArohaPrePush.ps1","Sanitize-ArohaV35Sources.ps1","Prune-ArohaLogs.ps1")
$moved = 0
Get-ChildItem "scripts\*.ps1" -ErrorAction SilentlyContinue | Where-Object { $keep -notcontains $_.Name } | ForEach-Object { Move-Item $_.FullName (Join-Path $archDir $_.Name) -Force; $moved++ }
Write-Host "[+] Archived $moved one-off script(s) to scripts\archive\." -ForegroundColor Yellow
git add .gitignore
if (Test-Path "tsconfig.json") { git add tsconfig.json }
Get-ChildItem "scripts\*.ps1" -ErrorAction SilentlyContinue | ForEach-Object { git add $_.FullName }
$st = @(git diff --cached --name-only)
if ($st.Count -gt 0) { git commit -m "chore(scripts): archive one-off scripts and track Phase 3 UBO helpers"; git push origin HEAD:main; git --no-pager log -1 --stat } else { Write-Host "[=] Nothing new to commit." -ForegroundColor Gray }
git status -sb