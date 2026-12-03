Set-StrictMode -Version Latest
$ErrorActionPreference = "Stop"

$htmlPath = "$(Split-Path -Parent $PSScriptRoot)\public\chladni_live.html"
$bakPath  = "$htmlPath.bak_$(Get-Date -Format 'yyyyMMdd-HHmmss')"
$raw      = [System.IO.File]::ReadAllText($htmlPath, [System.Text.Encoding]::UTF8)

[System.IO.File]::WriteAllText($bakPath, $raw, (New-Object System.Text.UTF8Encoding($false)))
Write-Host "[PASS] Backup saved: $bakPath" -ForegroundColor Green

$snippet = @"
<script>
(() => {
  if (typeof window.arohaCarrierHz !== "number" || !Number.isFinite(window.arohaCarrierHz)) {
    window.arohaCarrierHz = 136.1;
  }
  if (typeof window.arohaDeltaHz !== "number" || !Number.isFinite(window.arohaDeltaHz)) {
    window.arohaDeltaHz = 4.0;
  }
  const faders = window.ArohaCcFaders;
  if (faders && typeof faders.handleCcMessage === "function" && !faders.handleCcMessage._arohaWrapped) {
    const orig = faders.handleCcMessage.bind(faders);
    const wrapped = function (ccNum, ccVal) {
      const res = orig(ccNum, ccVal);
      if (typeof faders.mapCarrierHz === "function" && typeof faders.loadPrefs === "function") {
        const prefs = faders.loadPrefs();
        if (ccNum === prefs.ccCarrier) {
          window.arohaCarrierHz = Number(faders.mapCarrierHz(ccVal));
        } else if (ccNum === prefs.ccDelta) {
          window.arohaDeltaHz = Number(faders.mapDeltaHz(ccVal));
        }
      }
      return res;
    };
    wrapped._arohaWrapped = true;
    faders.handleCcMessage = wrapped;
  }
})();
</script>
"@

if ($raw -notmatch "_arohaWrapped") {
    $idx = $raw.LastIndexOf("</body>", [System.StringComparison]::OrdinalIgnoreCase)
    if ($idx -lt 0) {
        throw "Could not find </body> tag in $htmlPath"
    }
    $updated = $raw.Insert($idx, $snippet + "`r`n")
    [System.IO.File]::WriteAllText($htmlPath, $updated, (New-Object System.Text.UTF8Encoding($false)))
    Write-Host "[PASS] Patched $htmlPath with T5-03 carrier/delta window sync." -ForegroundColor Green
}
else {
    Write-Host "[INFO] _arohaWrapped already present in $htmlPath." -ForegroundColor Cyan
}