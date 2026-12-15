$ErrorActionPreference = "Stop"

$PresetPath = "C:\dev\aroha\aroha-matrix\phase3_preset.json"
$LogDir     = "C:\dev\aroha\aroha-matrix\logs"
$utf8NoBom  = New-Object System.Text.UTF8Encoding($false)
$timestamp  = Get-Date -Format "yyyyMMdd_HHmmss"

if (-not (Test-Path $PresetPath)) {
    Write-Error "Preset file not found: $PresetPath. Run scripts\Save-Phase3Preset.ps1 first."
    exit 1
}

$errors   = [System.Collections.Generic.List[string]]::new()
$warnings = [System.Collections.Generic.List[string]]::new()

# 1. File encoding & BOM verification
$bytes = [System.IO.File]::ReadAllBytes($PresetPath)
$hasBom = ($bytes.Length -ge 3 -and $bytes[0] -eq 0xEF -and $bytes[1] -eq 0xBB -and $bytes[2] -eq 0xBF)
if ($hasBom) {
    $errors.Add("Encoding violation: File contains a UTF-8 BOM (0xEF 0xBB 0xBF).")
}

$rawText = [System.IO.File]::ReadAllText($PresetPath, [System.Text.Encoding]::UTF8)
if ($rawText -match "Ã|RÄ") {
    $errors.Add("Encoding violation: Double-encoded UTF-8 mojibake detected in raw JSON text.")
}

# 2. JSON parse check
try {
    $data = $rawText | ConvertFrom-Json -ErrorAction Stop
} catch {
    Write-Error "Invalid JSON syntax in ${PresetPath}: $($_.Exception.Message)"
    exit 1
}

# Helper to resolve nested or flat keys
function Get-FieldValue {
    param($Obj, [string[]]$CandidatePaths)
    foreach ($path in $CandidatePaths) {
        $cur = $Obj
        $found = $true
        foreach ($seg in ($path -split '\.')) {
            if ($null -ne $cur -and $cur.PSObject.Properties.Name -contains $seg) {
                $cur = $cur.$seg
            } else {
                $found = $false
                break
            }
        }
        if ($found -and $null -ne $cur) {
            return $cur
        }
    }
    return $null
}

Write-Host "=== AROHA Phase 3 Preset Validation ===" -ForegroundColor Cyan
Write-Host "File : $PresetPath ($($bytes.Length) bytes, UTF8-NoBOM: $(-not $hasBom))" -ForegroundColor Gray

# 3. Core Schema & Gateway Fields
$gateway      = Get-FieldValue $data @("gateway", "gateway_id", "node", "preset.gateway")
$phase        = Get-FieldValue $data @("phase", "stage", "preset.phase")
$vertebrae    = Get-FieldValue $data @("vertebrae_count", "chladni.vertebrae_count", "resonance.vertebrae_count")
$focusState   = Get-FieldValue $data @("focus_state", "consciousness.focus_state", "entrainment.focus_state")
$harmonicLock = Get-FieldValue $data @("harmonic_lock", "chladni.harmonic_lock", "resonance.harmonic_lock")
$maramataka   = Get-FieldValue $data @("maramataka_phase", "lunar.maramataka_phase", "starmap.maramataka_phase")

if ([string]::IsNullOrWhiteSpace([string]$gateway)) {
    $warnings.Add("Missing gateway identifier field (expected 'gateway' or 'gateway_id', e.g., 'zenith_26').")
}
if ($null -ne $vertebrae -and [int]$vertebrae -ne 33) {
    $errors.Add("Expected vertebrae_count = 33, got '$vertebrae'.")
} elseif ($null -eq $vertebrae) {
    $warnings.Add("Field 'vertebrae_count' not present at top-level or nested chladni/resonance blocks.")
}

# 4. Chladni Standing-Wave Mode Parameters
$chladniMode = Get-FieldValue $data @("chladni_mode", "chladni.mode", "chladni.chladni_mode", "nodal_mode")
$mMode       = Get-FieldValue $data @("m_mode", "chladni.m_mode", "chladni.m", "m")
$nMode       = Get-FieldValue $data @("n_mode", "chladni.n_mode", "chladni.n", "n")
$resGain     = Get-FieldValue $data @("resonance_gain", "chladni.resonance_gain", "ubo.resonance_gain", "gain")

if ($null -ne $chladniMode -and $chladniMode -is [System.Array] -and $chladniMode.Count -ge 2) {
    if ($null -eq $mMode) { $mMode = $chladniMode[0] }
    if ($null -eq $nMode) { $nMode = $chladniMode[1] }
}

if ($null -eq $mMode -or $null -eq $nMode) {
    $errors.Add("Missing Chladni nodal mode indices (m_mode / n_mode or chladni_mode[m, n]).")
} else {
    $mInt = [int]$mMode
    $nInt = [int]$nMode
    if ($mInt -lt 1 -or $mInt -gt 16 -or $nInt -lt 1 -or $nInt -gt 16) {
        $warnings.Add("Chladni modes [$mInt, $nInt] fall outside typical 1..16 nodal range.")
    }
    if ($mInt -eq $nInt) {
        $warnings.Add("Degenerate diagonal Chladni mode [$mInt, $nInt] (m == n); expected asymmetric Phase 2/3 mode.")
    }
}

# 5. Synth & Binaural Entrainment Parameters
$synthObj    = Get-FieldValue $data @("synth", "audio", "web_audio", "synthesizer", "sound")
$carrierHz   = Get-FieldValue $data @("carrier_hz", "carrier_freq", "synth.carrier_hz", "synth.carrier", "audio.carrier_hz")
$beatHz      = Get-FieldValue $data @("beat_hz", "binaural_hz", "epsilon_hz", "synth.beat_hz", "entrainment.beat_hz")
$waveform    = Get-FieldValue $data @("waveform", "oscillator", "synth.waveform", "synth.oscillator")
$filterCutoff = Get-FieldValue $data @("filter_cutoff", "cutoff_hz", "synth.filter_cutoff", "synth.cutoff_hz")

if ($null -eq $synthObj -and $null -eq $carrierHz -and $null -eq $beatHz) {
    $warnings.Add("No dedicated 'synth' / 'audio' block or carrier_hz / beat_hz fields found.")
}
if ($null -ne $carrierHz) {
    $cVal = [double]$carrierHz
    if ($cVal -lt 20 -or $cVal -gt 20000) {
        $errors.Add("carrier_hz ($cVal Hz) is outside audible range (20 Hz - 20000 Hz).")
    }
}
if ($null -ne $beatHz) {
    $bVal = [double]$beatHz
    if ($bVal -lt 0.1 -or $bVal -gt 40.0) {
        $warnings.Add("beat_hz ($bVal Hz) is outside standard Epsilon/Delta/Theta/Alpha/Beta entrainment band (0.1 - 40 Hz).")
    }
}

# 6. Summary Table Output
$summary = [PSCustomObject]@{
    Gateway        = if ($gateway) { $gateway } else { "(unset)" }
    Phase          = if ($phase) { $phase } else { "(unset)" }
    Vertebrae      = if ($null -ne $vertebrae) { $vertebrae } else { "(unset)" }
    Chladni_MN     = if ($null -ne $mMode -and $null -ne $nMode) { "[$mMode, $nMode]" } else { "(missing)" }
    ResonanceGain  = if ($null -ne $resGain) { $resGain } else { "(unset)" }
    HarmonicLock   = if ($null -ne $harmonicLock) { $harmonicLock } else { "(unset)" }
    FocusState     = if ($focusState) { $focusState } else { "(unset)" }
    Maramataka     = if ($maramataka) { $maramataka } else { "(unset)" }
    CarrierHz      = if ($null -ne $carrierHz) { $carrierHz } else { "(unset)" }
    BeatHz         = if ($null -ne $beatHz) { $beatHz } else { "(unset)" }
    Waveform       = if ($waveform) { $waveform } else { "(unset)" }
    FilterCutoffHz = if ($null -ne $filterCutoff) { $filterCutoff } else { "(unset)" }
}

$summary | Format-List

Write-Host "Top-Level JSON Keys: $($data.PSObject.Properties.Name -join ', ')" -ForegroundColor Gray
if ($null -ne $synthObj -and $synthObj -is [PSCustomObject]) {
    Write-Host "Synth Object Keys  : $($synthObj.PSObject.Properties.Name -join ', ')" -ForegroundColor Gray
}

# 7. Report Findings & Write Audit Log
New-Item -ItemType Directory -Path $LogDir -Force | Out-Null
$logPath = Join-Path $LogDir "preset_validate_$timestamp.log"

$reportLines = [System.Collections.Generic.List[string]]::new()
$reportLines.Add("AROHA Phase 3 Preset Validation - $(Get-Date -Format 'o')")
$reportLines.Add("Target: $PresetPath")
$reportLines.Add(($summary | Out-String).Trim())

if ($warnings.Count -gt 0) {
    Write-Host "`n[!] Warnings ($($warnings.Count)):" -ForegroundColor Yellow
    foreach ($w in $warnings) {
        Write-Host "    - $w" -ForegroundColor Yellow
        $reportLines.Add("WARNING: $w")
    }
}

if ($errors.Count -gt 0) {
    Write-Host "`n[X] Validation Errors ($($errors.Count)):" -ForegroundColor Red
    foreach ($e in $errors) {
        Write-Host "    - $e" -ForegroundColor Red
        $reportLines.Add("ERROR: $e")
    }
    [System.IO.File]::WriteAllText($logPath, ($reportLines -join "`n") + "`n", $utf8NoBom)
    Write-Host "[*] Audit log saved to: $logPath" -ForegroundColor Gray
    exit 1
}

Write-Host "`n[+] Validation PASSED (0 errors, $($warnings.Count) warning(s))." -ForegroundColor Green
$reportLines.Add("STATUS: PASSED")
[System.IO.File]::WriteAllText($logPath, ($reportLines -join "`n") + "`n", $utf8NoBom)
Write-Host "[*] Audit log saved to: $logPath" -ForegroundColor Gray