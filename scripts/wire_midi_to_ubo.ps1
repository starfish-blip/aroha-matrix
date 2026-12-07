$htmlPath = "C:\Users\terry\aroha-matrix\public\chladni_live.html"
if (-not (Test-Path $htmlPath)) { throw "Target file not found: $htmlPath" }
$stamp = Get-Date -Format "yyyyMMdd_HHmmss"
Copy-Item -Path $htmlPath -Destination "$htmlPath.$stamp.bak" -Force
$content = Get-Content -Path $htmlPath -Raw -Encoding UTF8
if ($content -match "id=\"aroha-midi-ubo-bridge\"") { Write-Output "aroha-midi-ubo-bridge already present in $htmlPath"; exit 0 }
$uboBridgeBlock = @'
<script id="aroha-midi-ubo-bridge">
(() => {
  if (window.__arohaMidiUboBridge) return;
  const config = { carrierSlot: 4, ccModSlot: 5, noteNormSlot: 6, minHz: 65.406, maxHz: 1046.502 };
  const clamp01 = (v) => Math.max(0, Math.min(1, Number(v) || 0));
  const clampNeg1Pos1 = (v) => Math.max(-1, Math.min(1, Number(v) || 0));
  function syncMidiToUbo() {
    const ubo = window.__arohaUboData;
    if (!(ubo instanceof Float32Array) || ubo.length < 12) return false;
    const st = window.__arohaOxygenCarrierMod && window.__arohaOxygenCarrierMod.state;
    if (!st) return false;
    const hz = Number(st.modulatedCarrierHz ?? st.baseCarrierHz ?? 136.1);
    const carrierNorm = clamp01((hz - config.minHz) / (config.maxHz - config.minHz));
    const ccMod = clampNeg1Pos1(st.ccModNormalized ?? 0);
    const noteNorm = clamp01((Number(st.lastNote ?? 60)) / 127);
    ubo[config.carrierSlot] = carrierNorm;
    ubo[config.ccModSlot] = ccMod;
    ubo[config.noteNormSlot] = noteNorm;
    if (window.__arohaLerpedState && typeof window.__arohaLerpedState === "object") {
      window.__arohaLerpedState.uboCarrierNorm = carrierNorm;
      window.__arohaLerpedState.uboCcMod = ccMod;
      window.__arohaLerpedState.uboNoteNorm = noteNorm;
    }
    if (typeof window.__arohaUploadUbo === "function") window.__arohaUploadUbo(ubo);
    return true;
  }
  if (window.__arohaOxygenCarrierMod && typeof window.__arohaOxygenCarrierMod.handleMidiBytes === "function") {
    const prevHandler = window.__arohaOxygenCarrierMod.handleMidiBytes;
    window.__arohaOxygenCarrierMod.handleMidiBytes = function(bytes) {
      const r = prevHandler.apply(this, arguments);
      syncMidiToUbo();
      return r;
    };
  }
  const prevSim = window.__arohaSimulateMidi;
  window.__arohaSimulateMidi = function(bytes) {
    if (typeof prevSim === "function") prevSim(bytes);
    syncMidiToUbo();
  };
  window.__arohaMidiUboBridge = { config, syncMidiToUbo };
  syncMidiToUbo();
})();
</script>
'@
$updated = if ($content -match "</body>") { $content -replace "</body>", ($uboBridgeBlock + "`r`n</body>") } else { $content + "`r`n" + $uboBridgeBlock }
Set-Content -Path $htmlPath -Value $updated -Encoding UTF8
Write-Output "Wired MIDI UBO bridge into $htmlPath (backup: $htmlPath.$stamp.bak)"
