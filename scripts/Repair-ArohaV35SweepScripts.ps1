[CmdletBinding()]
param(
    [string]$RepoRoot = "C:\dev\aroha\aroha-matrix",
    [switch]$SkipRun
)

$ErrorActionPreference = "Stop"
Set-Location $RepoRoot

$utf8NoBom = New-Object System.Text.UTF8Encoding($false)
$timestamp = Get-Date -Format "yyyyMMdd_HHmmss"
$backupDir = Join-Path $RepoRoot ("logs\backups\patch_" + $timestamp)
$logFile   = Join-Path $RepoRoot ("logs\patch_invariants_strict_" + $timestamp + ".log")

New-Item -ItemType Directory -Path $backupDir -Force | Out-Null
New-Item -ItemType Directory -Path (Join-Path $RepoRoot "logs") -Force | Out-Null

function Write-Log {
    param([string]$Message)
    $line = "[{0}] {1}" -f (Get-Date -Format "HH:mm:ss"), $Message
    Write-Host $line
    Add-Content -Path $logFile -Value $line -Encoding UTF8
}

function Write-Utf8NoBom {
    param(
        [string]$Path,
        [string]$Content
    )
    $normalized = $Content -replace "`r`n", "`n"
    $normalized = $normalized -replace "`n", "`r`n"
    [System.IO.File]::WriteAllText($Path, $normalized, $utf8NoBom)
}

Write-Log "=== AROHA v35 Sweep Script Repair ($timestamp) ==="

$invariantsPath = Join-Path $RepoRoot "scripts\Verify-ArohaV35ConstitutionalInvariants.ps1"
$sanitizePath   = Join-Path $RepoRoot "scripts\Sanitize-ArohaV35Sources.ps1"
$tsconfigPath   = Join-Path $RepoRoot "tsconfig.json"

foreach ($req in @($invariantsPath, $sanitizePath, $tsconfigPath)) {
    if (-not (Test-Path $req)) {
        throw "Required file missing: $req"
    }
}

# 1. Backup existing files before touching disk
Copy-Item -Path $invariantsPath -Destination (Join-Path $backupDir "Verify-ArohaV35ConstitutionalInvariants.ps1") -Force
Copy-Item -Path $sanitizePath   -Destination (Join-Path $backupDir "Sanitize-ArohaV35Sources.ps1") -Force
Copy-Item -Path $tsconfigPath   -Destination (Join-Path $backupDir "tsconfig.json") -Force
Write-Log "Backed up original files to $backupDir"

# 2. Audit and normalize root tsconfig.json for TypeScript 7.0.2 (TS2688, TS5108, TS5011)
$rawTsConfig = [System.IO.File]::ReadAllText($tsconfigPath, [System.Text.Encoding]::UTF8)
$cleanTsJson = [regex]::Replace($rawTsConfig, '(?m)^\s*//.*$', '')
$tsObj = $cleanTsJson | ConvertFrom-Json

if ($null -eq $tsObj.compilerOptions) {
    $tsObj | Add-Member -NotePropertyName "compilerOptions" -NotePropertyValue (New-Object PSObject) -Force
}

$co = $tsObj.compilerOptions
$removedTs7Options = @(
    "baseUrl",
    "importsNotUsedAsValues",
    "preserveValueImports",
    "suppressImplicitAnyIndexErrors",
    "keyofStringsOnly",
    "noImplicitUseStrict",
    "out"
)

$tsConfigModified = $false
foreach ($opt in $removedTs7Options) {
    if ($co.PSObject.Properties.Name -contains $opt) {
        $co.PSObject.Properties.Remove($opt)
        $tsConfigModified = $true
        Write-Log "Removed TS7-incompatible option from tsconfig.json: $opt"
    }
}

if ($co.PSObject.Properties.Name -contains "moduleResolution") {
    $mr = [string]$co.moduleResolution
    if ($mr -match '^(node|node10)$') {
        $co.moduleResolution = "bundler"
        $tsConfigModified = $true
        Write-Log "Updated tsconfig.json moduleResolution from '$mr' to 'bundler' (fixes TS5108)"
    }
}

if (-not ($co.PSObject.Properties.Name -contains "rootDir") -or [string]::IsNullOrWhiteSpace([string]$co.rootDir)) {
    $co | Add-Member -NotePropertyName "rootDir" -NotePropertyValue "." -Force
    $tsConfigModified = $true
    Write-Log "Set explicit rootDir='.' in tsconfig.json (fixes TS5011)"
}

# Filter compilerOptions.types to only @types packages actually installed on disk (fixes TS2688)
$typesRoot = Join-Path $RepoRoot "node_modules\@types"
$installedTypes = @()
if (Test-Path $typesRoot) {
    $installedTypes = @(Get-ChildItem -Path $typesRoot -Directory | Select-Object -ExpandProperty Name)
}

if ($co.PSObject.Properties.Name -contains "types") {
    $declaredTypes = @($co.types)
    $validTypes = @($declaredTypes | Where-Object { $installedTypes -contains $_ })
    if ($validTypes.Count -ne $declaredTypes.Count) {
        $co.types = $validTypes
        $tsConfigModified = $true
        Write-Log ("Filtered tsconfig.json types to installed @types: [{0}] (fixes TS2688)" -f ($validTypes -join ", "))
    }
} else {
    $co | Add-Member -NotePropertyName "types" -NotePropertyValue $installedTypes -Force
    $tsConfigModified = $true
    Write-Log ("Pinned tsconfig.json types to installed @types: [{0}] (fixes TS2688)" -f ($installedTypes -join ", "))
}

if ($tsConfigModified) {
    $updatedTsConfigJson = $tsObj | ConvertTo-Json -Depth 10
    Write-Utf8NoBom -Path $tsconfigPath -Content $updatedTsConfigJson
    Write-Log "Wrote updated tsconfig.json (UTF-8 without BOM)"
} else {
    Write-Log "tsconfig.json already compatible with TypeScript 7.0.2"
}

# 3. Inspect and patch scripts\Verify-ArohaV35ConstitutionalInvariants.ps1
$invText = [System.IO.File]::ReadAllText($invariantsPath, [System.Text.Encoding]::UTF8)
Write-Log "--- Current tsc/tsconfig lines in Verify-ArohaV35ConstitutionalInvariants.ps1 ---"
$invLines = $invText -split "`r?`n"
for ($i = 0; $i -lt $invLines.Count; $i++) {
    if ($invLines[$i] -match 'tsc|tsconfig|TS2688|TS5108|TS5011|moduleResolution|baseUrl|rootDir|--types') {
        Write-Log ("Line {0}: {1}" -f ($i + 1), $invLines[$i].Trim())
    }
}

$patchedInv = $invText

# Replace legacy CLI flags and inline JSON keys that trigger TS5108 / TS2688 / TS5011
$patchedInv = [regex]::Replace($patchedInv, '--moduleResolution\s+["'']?(node|node10)["'']?', '--moduleResolution bundler')
$patchedInv = [regex]::Replace($patchedInv, '"moduleResolution"\s*:\s*"(node|node10)"', '"moduleResolution": "bundler"')
$patchedInv = [regex]::Replace($patchedInv, '(?m)^\s*"baseUrl"\s*:.*,\r?\n', '')
$patchedInv = [regex]::Replace($patchedInv, '--baseUrl\s+\S+', '')
$patchedInv = [regex]::Replace($patchedInv, '--types\s+["'']?[^\s"'']+["'']?', '')

if ($patchedInv -match '"compilerOptions"\s*:\s*\{') {
    if ($patchedInv -notmatch '"rootDir"\s*:') {
        $patchedInv = [regex]::Replace(
            $patchedInv,
            '("compilerOptions"\s*:\s*\{)',
            '$1 "rootDir": ".",'
        )
    }
}

$tscHelperBlock = @(
    '# --- AROHA v35 TS7-Safe Compiler Runner (Fixes TS2688, TS5108, TS5011) ---',
    'function Invoke-ArohaTsCheck {',
    '    param(',
    '        [string]$ProjectRoot = "C:\dev\aroha\aroha-matrix"',
    '    )',
    '    $localTsc = Join-Path $ProjectRoot "node_modules\.bin\tsc.cmd"',
    '    if (-not (Test-Path $localTsc)) {',
    '        throw "Local TypeScript compiler not found at $localTsc"',
    '    }',
    '    $rootTsConfig = Join-Path $ProjectRoot "tsconfig.json"',
    '    $output = & $localTsc -p $rootTsConfig --noEmit --rootDir $ProjectRoot 2>&1',
    '    $code = $LASTEXITCODE',
    '    return [PSCustomObject]@{',
    '        ExitCode = $code',
    '        Output   = ($output -join "`r`n")',
    '    }',
    '}'
) -join "`r`n"

if ($patchedInv -notmatch 'function Invoke-ArohaTsCheck') {
    if ($patchedInv -match '(?s)(^\[CmdletBinding\(\)\]\s*param\s*\(.*?\)\s*\r?\n)') {
        $patchedInv = [regex]::Replace(
            $patchedInv,
            '(?s)(^\[CmdletBinding\(\)\]\s*param\s*\(.*?\)\s*\r?\n)',
            ('$1' + "`r`n" + $tscHelperBlock + "`r`n"),
            1
        )
    } elseif ($patchedInv -match '(?s)(^param\s*\(.*?\)\s*\r?\n)') {
        $patchedInv = [regex]::Replace(
            $patchedInv,
            '(?s)(^param\s*\(.*?\)\s*\r?\n)',
            ('$1' + "`r`n" + $tscHelperBlock + "`r`n"),
            1
        )
    } else {
        $patchedInv = $tscHelperBlock + "`r`n" + $patchedInv
    }
}

# Normalize standalone tsc calls passing bare .ts files or temp tsconfigs to use root tsconfig.json + --rootDir
$patchedInv = [regex]::Replace(
    $patchedInv,
    '(?m)^(?<indent>[ \t]*)(?:&\s*)?(?:npx\s+tsc|\.\\node_modules\\\.bin\\tsc\.cmd|\$tsc\w*)\s+(?!-p\b|--project\b)[^\r\n]*--noEmit[^\r\n]*$',
    '${indent}& (Join-Path $RepoRoot "node_modules\.bin\tsc.cmd") -p (Join-Path $RepoRoot "tsconfig.json") --noEmit --rootDir $RepoRoot'
)

$patchedInv = [regex]::Replace(
    $patchedInv,
    '(?m)(&?\s*(?:npx\s+tsc|\.\\node_modules\\\.bin\\tsc\.cmd|\$tsc\w*)\s+)(?:-p|--project)\s+\$(?!rootTsConfig|tsconfigPath)\w+([^\r\n]*)',
    '& (Join-Path $RepoRoot "node_modules\.bin\tsc.cmd") -p (Join-Path $RepoRoot "tsconfig.json") --noEmit --rootDir $RepoRoot'
)

Write-Utf8NoBom -Path $invariantsPath -Content $patchedInv
Write-Log "Patched scripts\Verify-ArohaV35ConstitutionalInvariants.ps1 (UTF-8 without BOM)"

# 4. Inspect and add -Strict parameter to scripts\Sanitize-ArohaV35Sources.ps1
$sanText = [System.IO.File]::ReadAllText($sanitizePath, [System.Text.Encoding]::UTF8)
Write-Log "--- Current param() block in Sanitize-ArohaV35Sources.ps1 ---"
$sanLines = $sanText -split "`r?`n"
for ($i = 0; $i -lt [Math]::Min(20, $sanLines.Count); $i++) {
    Write-Log ("Line {0}: {1}" -f ($i + 1), $sanLines[$i])
}

$patchedSan = $sanText

if ($patchedSan -notmatch '\$Strict\b') {
    if ($patchedSan -match '(?s)param\s*\((?<params>.*?)\)') {
        $existingParams = $Matches['params'].Trim()
        if ([string]::IsNullOrWhiteSpace($existingParams)) {
            $newParamBlock = "param(`r`n    [switch]`$Strict`r`n)"
        } else {
            $newParamBlock = "param(`r`n    $existingParams,`r`n    [switch]`$Strict`r`n)"
        }
        $patchedSan = [regex]::Replace($patchedSan, '(?s)param\s*\(.*?\)', $newParamBlock, 1)
        Write-Log "Added [switch]`$Strict to existing param() block in Sanitize-ArohaV35Sources.ps1"
    } else {
        $headerParam = "[CmdletBinding()]`r`nparam(`r`n    [switch]`$Strict`r`n)`r`n`r`n"
        $patchedSan = $headerParam + $patchedSan
        Write-Log "Prepended [CmdletBinding()] param([switch]`$Strict) to Sanitize-ArohaV35Sources.ps1"
    }
} else {
    Write-Log "Sanitize-ArohaV35Sources.ps1 already declares `$Strict"
}

$strictGuardBlock = @(
    '',
    '# --- AROHA v35 -Strict Gate Enforcement ---',
    'if ($Strict) {',
    '    $strictViolations = New-Object System.Collections.Generic.List[string]',
    '    $scanDirs = @("src", "scripts", "public") | ForEach-Object { Join-Path $PSScriptRoot ("..\" + $_) } | Where-Object { Test-Path $_ }',
    '    $scanFiles = foreach ($d in $scanDirs) {',
    '        Get-ChildItem -Path $d -Recurse -File -Include *.ts,*.tsx,*.js,*.cjs,*.mjs,*.html,*.ps1 |',
    '            Where-Object { $_.FullName -notmatch ''\\node_modules\\|\\dist\\|\\\.git\\'' }',
    '    }',
    '',
    '    foreach ($file in $scanFiles) {',
    '        $bytes = [System.IO.File]::ReadAllBytes($file.FullName)',
    '        if ($bytes.Length -ge 3 -and $bytes[0] -eq 0xEF -and $bytes[1] -eq 0xBB -and $bytes[2] -eq 0xBF) {',
    '            $strictViolations.Add("UTF-8 BOM present: $($file.FullName)")',
    '        }',
    '        $content = [System.IO.File]::ReadAllText($file.FullName, [System.Text.Encoding]::UTF8)',
    '        if ($content -match ''(?m)^<<<<<<< |^=======$|^>>>>>>> '') {',
    '            $strictViolations.Add("Git conflict marker: $($file.FullName)")',
    '        }',
    '        if ($file.Extension -in @(''.ts'', ''.tsx'', ''.js'', ''.cjs'', ''.mjs'')) {',
    '            if ($content -match ''@ts-ignore|@ts-nocheck|@ts-expect-error'') {',
    '                $strictViolations.Add("TypeScript suppression directive: $($file.FullName)")',
    '            }',
    '        }',
    '    }',
    '',
    '    if ($strictViolations.Count -gt 0) {',
    '        Write-Error ("[STRICT FAIL] Sanitize-ArohaV35Sources.ps1 found {0} violation(s):`r`n - {1}" -f $strictViolations.Count, ($strictViolations -join "`r`n - "))',
    '        exit 1',
    '    }',
    '    Write-Host "[STRICT PASS] Zero BOMs, conflict markers, or TS suppressions across scanned sources."',
    '}'
) -join "`r`n"

if ($patchedSan -notmatch 'AROHA v35 -Strict Gate Enforcement') {
    if ($patchedSan -match '(?m)^[ \t]*exit\s+0[ \t]*\r?\n?\s*$') {
        $patchedSan = [regex]::Replace(
            $patchedSan,
            '(?m)^([ \t]*exit\s+0[ \t]*\r?\n?\s*)$',
            ($strictGuardBlock + "`r`n`$1")
        )
    } else {
        $patchedSan = $patchedSan + "`r`n" + $strictGuardBlock
    }
    Write-Log "Appended -Strict enforcement check to Sanitize-ArohaV35Sources.ps1"
}

Write-Utf8NoBom -Path $sanitizePath -Content $patchedSan
Write-Log "Patched scripts\Sanitize-ArohaV35Sources.ps1 (UTF-8 without BOM)"

if (-not $SkipRun) {
    Write-Log "=== Running Sanitize-ArohaV35Sources.ps1 -Strict ==="
    $sanOut = & powershell.exe -NoProfile -ExecutionPolicy Bypass -File $sanitizePath -Strict 2>&1
    $sanCode = $LASTEXITCODE
    $sanOut | ForEach-Object { Write-Log ("  [Sanitize] " + $_) }
    Write-Log "Sanitize-ArohaV35Sources.ps1 exit code: $sanCode"
    if ($sanCode -ne 0) {
        throw "Sanitize-ArohaV35Sources.ps1 -Strict failed with exit code $sanCode"
    }

    Write-Log "=== Running Verify-ArohaV35ConstitutionalInvariants.ps1 ==="
    $invOut = & powershell.exe -NoProfile -ExecutionPolicy Bypass -File $invariantsPath 2>&1
    $invCode = $LASTEXITCODE
    $invOut | ForEach-Object { Write-Log ("  [Invariants] " + $_) }
    Write-Log "Verify-ArohaV35ConstitutionalInvariants.ps1 exit code: $invCode"
    if ($invCode -ne 0) {
        throw "Verify-ArohaV35ConstitutionalInvariants.ps1 failed with exit code $invCode"
    }

    Write-Log "=== ALL PATCHED GATES PASSED ==="
}