Set-StrictMode -Version Latest
$ErrorActionPreference = "Stop"
Set-Location "$(Split-Path -Parent $PSScriptRoot)"

$specPath = ".\tests\T5-03_chladni_live_hud_verify.spec.mjs"
$tmpSpec  = ".\tests\_t503_3013.spec.mjs"
$raw = [System.IO.File]::ReadAllText($specPath, [System.Text.Encoding]::UTF8)
$patched = $raw -replace 'const PAGE_URL = `\$\{BASE_URL\}/public/chladni_live\.html`;', 'const PAGE_URL = "http://127.0.0.1:3013/chladni_live.html";'
[System.IO.File]::WriteAllText($tmpSpec, $patched, (New-Object System.Text.UTF8Encoding($false)))

try {
    npx playwright test $tmpSpec
}
finally {
    if (Test-Path $tmpSpec) { Remove-Item $tmpSpec -Force }
}