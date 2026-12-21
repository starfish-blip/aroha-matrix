$ErrorActionPreference = 'Stop'
Set-Location 'C:\dev\aroha\aroha-matrix'

$localTsc = Join-Path $PWD 'node_modules\typescript\bin\tsc'
if (-not (Test-Path $localTsc)) {
    throw "Local TypeScript compiler missing at $localTsc"
}

$runnerCjs = Join-Path $PWD 'scripts\verify-p7-runner.cjs'
if (-not (Test-Path $runnerCjs)) {
    throw "Missing Priority 7 test runner at $runnerCjs"
}

$tempBuildDir = Join-Path $env:TEMP ("aroha_p7_verify_" + [Guid]::NewGuid().ToString("N"))
New-Item -ItemType Directory -Path $tempBuildDir -Force | Out-Null

try {
    & node $localTsc --ignoreConfig --strict --target ES2022 --module CommonJS --types node --outDir $tempBuildDir `
        (Join-Path $PWD 'src\living_state\LivingStateTypes.ts') `
        (Join-Path $PWD 'src\living_state\LivingStateEngine.ts') `
        (Join-Path $PWD 'src\homeostasis\MauriHomeostasisTypes.ts') `
        (Join-Path $PWD 'src\knowledge_graph\KnowledgeGraphTypes.ts') `
        (Join-Path $PWD 'src\knowledge_graph\KnowledgeGraphEngine.ts') `
        (Join-Path $PWD 'src\resonance_lab\ResonanceLabTypes.ts') `
        (Join-Path $PWD 'src\resonance_lab\ResonanceLaboratoryEngine.ts')
    if ($LASTEXITCODE -ne 0) {
        throw "Priority 7 TypeScript compilation failed ($LASTEXITCODE)"
    }

    & node $runnerCjs $tempBuildDir
    if ($LASTEXITCODE -ne 0) {
        throw "Priority 7 verification assertions failed ($LASTEXITCODE)"
    }
}
finally {
    if (Test-Path $tempBuildDir) {
        Remove-Item -Path $tempBuildDir -Recurse -Force -ErrorAction SilentlyContinue
    }
}