[CmdletBinding()]
param(
    [string]$RepoRoot = "C:\dev\aroha\aroha-matrix",
    [int]$AppPort = 8080,
    [int]$WsPort = 8765,
    [switch]$CopyToClipboard
)

Set-Location $RepoRoot
$PSDefaultParameterValues["Invoke-WebRequest:UseBasicParsing"] = $true

$utf8NoBom = New-Object System.Text.UTF8Encoding($false)
$timestamp = Get-Date -Format "yyyyMMdd_HHmmss"
$logDir = Join-Path $RepoRoot "logs"
$backupDir = Join-Path $logDir ("backup_live_chain_" + $timestamp)
$distDir = Join-Path $RepoRoot "dist\v35"
$typesNodeDir = Join-Path $distDir "types\node"
$reportPath = Join-Path $logDir ("aroha_v35_live_chain_" + $timestamp + ".txt")

New-Item -ItemType Directory -Path $logDir -Force | Out-Null
New-Item -ItemType Directory -Path $backupDir -Force | Out-Null
New-Item -ItemType Directory -Path $typesNodeDir -Force | Out-Null

$out = New-Object System.Collections.Generic.List[string]
function Log-Line {
    param([string]$Text = "", [ConsoleColor]$Color = [ConsoleColor]::Gray)
    $out.Add($Text)
    Write-Host $Text -ForegroundColor $Color
}

function Write-NoBom {
    param([string]$Path, [string]$Text, [switch]$UseLf)
    $norm = $Text -replace "`r`n", "`n"
    if (-not $UseLf) {
        $norm = $norm -replace "`n", "`r`n"
    }
    [System.IO.File]::WriteAllText($Path, $norm, $utf8NoBom)
}

Log-Line ("AROHA v35 LIVE CHAIN BUILD, EXPRESS BIND & E2E TEST - " + (Get-Date -Format "yyyy-MM-dd HH:mm:ss zzz")) ([ConsoleColor]::Green)

# ============================================================================
# 1. BUILD dist\v35 WITH NATIVE typeRoots NODE DECLARATIONS (FIXES TS2591)
# ============================================================================
Log-Line "`n=== 1. COMPILE dist\v35 RUNTIME BUNDLE ===" ([ConsoleColor]::Cyan)

$nodeIndexDts = @(
    'declare module "node:fs" {',
    '  export function readFileSync(path: string, encoding: "utf8"): string;',
    '  export function writeFileSync(path: string, data: string, encoding: "utf8"): void;',
    '  export function appendFileSync(path: string, data: string, encoding: "utf8"): void;',
    '  export function existsSync(path: string): boolean;',
    '  export function mkdirSync(path: string, options?: { recursive?: boolean }): string | undefined;',
    '}',
    'declare module "node:path" {',
    '  export function dirname(path: string): string;',
    '}',
    'declare module "node:crypto" {',
    '  export interface Hash {',
    '    update(data: string, inputEncoding: "utf8"): Hash;',
    '    digest(encoding: "hex"): string;',
    '  }',
    '  export function createHash(algorithm: string): Hash;',
    '  export function createHmac(algorithm: string, key: string): Hash;',
    '  export function timingSafeEqual(a: Uint8Array, b: Uint8Array): boolean;',
    '}',
    'declare module "crypto" {',
    '  export * from "node:crypto";',
    '}',
    'declare const Buffer: {',
    '  from(input: string, encoding: "hex" | "utf8"): Uint8Array;',
    '};'
) -join "`n"

$tsconfigBuild = @(
    '{',
    '  "compilerOptions": {',
    '    "target": "ES2022",',
    '    "module": "nodenext",',
    '    "moduleResolution": "nodenext",',
    '    "typeRoots": ["./types"],',
    '    "types": ["node"],',
    '    "rootDir": "../../src",',
    '    "outDir": ".",',
    '    "strict": true,',
    '    "skipLibCheck": true',
    '  },',
    '  "include": [',
    '    "../../src/verification/EvidenceAuthenticator.ts",',
    '    "../../src/verification/ExternalCheckpoint.ts",',
    '    "../../src/verification/TelemetryCheckpointBridge.ts",',
    '    "../../src/accountability/PunaChangeRecord.ts",',
    '    "../../src/accountability/PunaAccountabilityLedger.ts",',
    '    "../../src/accountability/PunaStateTransitionGuard.ts"',
    '  ]',
    '}'
) -join "`n"

Write-NoBom -Path (Join-Path $typesNodeDir "index.d.ts") -Text $nodeIndexDts -UseLf
Write-NoBom -Path (Join-Path $distDir "tsconfig.build.json") -Text $tsconfigBuild -UseLf
Write-NoBom -Path (Join-Path $distDir "package.json") -Text '{"type":"module"}' -UseLf

$localTsc = Join-Path $RepoRoot "node_modules\.bin\tsc.cmd"
(& $localTsc -p (Join-Path $distDir "tsconfig.build.json") 2>&1) | ForEach-Object { Log-Line ("  " + $_) }
if ($LASTEXITCODE -ne 0) {
    Log-Line "[FAIL] dist\v35 compilation failed." ([ConsoleColor]::Red)
    Write-NoBom -Path $reportPath -Text ($out -join "`r`n")
    exit 1
}
Log-Line "  [OK] Compiled dist\v35 ESM bundle cleanly." ([ConsoleColor]::Green)

# ============================================================================
# 2. ENSURE server.cjs BINDS CHECKPOINT ROUTES TO EXPRESS `app`
# ============================================================================
Log-Line "`n=== 2. VERIFY EXPRESS `app` BINDING IN server.cjs ===" ([ConsoleColor]::Cyan)

$serverRouteBlock = @(
    '// === AROHA v35 TELEMETRY CHECKPOINT & PUNA LEDGER ROUTES ===',
    '(function registerArohaV35CheckpointRoutes(targetApp) {',
    '  if (!targetApp || typeof targetApp.post !== "function" || typeof targetApp.get !== "function") {',
    '    return;',
    '  }',
    '  const expressLib = require("express");',
    '  const nodePath = require("node:path");',
    '  const { pathToFileURL } = require("node:url");',
    '',
    '  let runtimePromise = null;',
    '  async function getRuntime() {',
    '    if (!runtimePromise) {',
    '      runtimePromise = (async () => {',
    '        const distBase = nodePath.join(__dirname, "dist", "v35");',
    '        const [authMod, cpMod, bridgeMod, ledgerMod, guardMod] = await Promise.all([',
    '          import(pathToFileURL(nodePath.join(distBase, "verification", "EvidenceAuthenticator.js")).href),',
    '          import(pathToFileURL(nodePath.join(distBase, "verification", "ExternalCheckpoint.js")).href),',
    '          import(pathToFileURL(nodePath.join(distBase, "verification", "TelemetryCheckpointBridge.js")).href),',
    '          import(pathToFileURL(nodePath.join(distBase, "accountability", "PunaAccountabilityLedger.js")).href),',
    '          import(pathToFileURL(nodePath.join(distBase, "accountability", "PunaStateTransitionGuard.js")).href),',
    '        ]);',
    '        const ledgerPath =',
    '          process.env.AROHA_PUNA_LEDGER_PATH ||',
    '          nodePath.join(__dirname, "logs", "puna_telemetry_ledger.jsonl");',
    '        const maxAgeMs = Number(process.env.AROHA_EVIDENCE_MAX_AGE_MS || 30000);',
    '        const hmacSecret = process.env.AROHA_EVIDENCE_HMAC_SECRET || undefined;',
    '',
    '        const authenticator = new authMod.EvidenceAuthenticator({ maxAgeMs, hmacSecret });',
    '        const checkpoint = new cpMod.ExternalCheckpoint(authenticator);',
    '        const ledger = new ledgerMod.PunaAccountabilityLedger(ledgerPath);',
    '        const guard = new guardMod.PunaStateTransitionGuard({',
    '          initialState: process.env.AROHA_INITIAL_STATE || "INIT",',
    '          ledger,',
    '          maxDegradedBeforeTrip: 3,',
    '        });',
    '        const bridge = new bridgeMod.TelemetryCheckpointBridge({ checkpoint, guard });',
    '        return { bridge, ledger, guard };',
    '      })();',
    '    }',
    '    return runtimePromise;',
    '  }',
    '',
    '  targetApp.post("/api/checkpoint/telemetry", expressLib.json({ limit: "256kb" }), async (req, res) => {',
    '    try {',
    '      const body = req.body && typeof req.body === "object" ? req.body : {};',
    '      if (!body.eventId || !body.channel || !body.nodeSource || !body.actor || !body.toState) {',
    '        return res.status(400).json({',
    '          ok: false,',
    '          error: "MISSING_REQUIRED_FIELDS",',
    '          required: ["eventId", "channel", "nodeSource", "actor", "toState"],',
    '        });',
    '      }',
    '      const { bridge, ledger } = await getRuntime();',
    '      const result = await bridge.processTelemetry({',
    '        eventId: String(body.eventId),',
    '        channel: String(body.channel),',
    '        nodeSource: String(body.nodeSource),',
    '        actor: String(body.actor),',
    '        ...(body.fromState ? { fromState: String(body.fromState) } : {}),',
    '        toState: String(body.toState),',
    '        ...(body.observedAt ? { observedAt: String(body.observedAt) } : {}),',
    '        payload: body.payload !== undefined ? body.payload : {},',
    '        ...(body.digest ? { digest: String(body.digest) } : {}),',
    '        ...(body.signature ? { signature: String(body.signature) } : {}),',
    '        ...(typeof body.allowQuarantineOnStale === "boolean"',
    '          ? { allowQuarantineOnStale: body.allowQuarantineOnStale }',
    '          : {}),',
    '      });',
    '      const statusCode = result.transition.committed',
    '        ? 200',
    '        : result.decision.outcome === "QUARANTINED"',
    '          ? 409',
    '          : 422;',
    '      return res.status(statusCode).json({',
    '        ok: result.transition.committed,',
    '        outcome: result.decision.outcome,',
    '        decision: result.decision,',
    '        transition: result.transition,',
    '        ledgerHeadHash: ledger.getHeadHash(),',
    '        ledgerEntryCount: ledger.getEntries().length,',
    '      });',
    '    } catch (err) {',
    '      return res.status(500).json({',
    '        ok: false,',
    '        error: "CHECKPOINT_BRIDGE_ERROR",',
    '        message: err instanceof Error ? err.message : String(err),',
    '      });',
    '    }',
    '  });',
    '',
    '  targetApp.get("/api/checkpoint/ledger", async (_req, res) => {',
    '    try {',
    '      const { ledger, guard } = await getRuntime();',
    '      const verification = ledger.reloadAndVerify();',
    '      return res.status(verification.valid ? 200 : 409).json({',
    '        ok: verification.valid,',
    '        currentState: guard.getCurrentState(),',
    '        circuitTripped: guard.isTripped(),',
    '        consecutiveDegradedTransitions: guard.getConsecutiveDegradedTransitions(),',
    '        headHash: ledger.getHeadHash(),',
    '        verification,',
    '        recentEntries: ledger.getEntries().slice(-20),',
    '      });',
    '    } catch (err) {',
    '      return res.status(500).json({',
    '        ok: false,',
    '        error: "LEDGER_INSPECT_ERROR",',
    '        message: err instanceof Error ? err.message : String(err),',
    '      });',
    '    }',
    '  });',
    '',
    '  targetApp.post("/api/checkpoint/clear", expressLib.json({ limit: "32kb" }), async (_req, res) => {',
    '    try {',
    '      const { guard } = await getRuntime();',
    '      guard.clearDegradedState();',
    '      return res.status(200).json({',
    '        ok: true,',
    '        currentState: guard.getCurrentState(),',
    '        circuitTripped: guard.isTripped(),',
    '        consecutiveDegradedTransitions: guard.getConsecutiveDegradedTransitions(),',
    '      });',
    '    } catch (err) {',
    '      return res.status(500).json({',
    '        ok: false,',
    '        error: "CIRCUIT_CLEAR_ERROR",',
    '        message: err instanceof Error ? err.message : String(err),',
    '      });',
    '    }',
    '  });',
    '})(app);'
) -join "`r`n"

$serverCjsPath = Join-Path $RepoRoot "server.cjs"
Copy-Item -Path $serverCjsPath -Destination (Join-Path $backupDir "server.cjs") -Force
$srvRaw = [System.IO.File]::ReadAllText($serverCjsPath, [System.Text.Encoding]::UTF8)

if ($srvRaw -match "// === AROHA v35 TELEMETRY CHECKPOINT & PUNA LEDGER ROUTES ===") {
    $updatedSrv = [regex]::Replace(
        $srvRaw,
        '(?s)// === AROHA v35 TELEMETRY CHECKPOINT & PUNA LEDGER ROUTES ===.*?}\)\([A-Za-z_$][A-Za-z0-9_$]*\);\s*',
        ($serverRouteBlock + "`r`n`r`n"),
        1
    )
} else {
    $listenMatch = [regex]::Match($srvRaw, '(?m)^[ \t]*(?:server|app)\.listen\s*\(')
    if (-not $listenMatch.Success) {
        Log-Line "[FAIL] Could not find .listen() in server.cjs." ([ConsoleColor]::Red)
        exit 1
    }
    $updatedSrv = $srvRaw.Insert($listenMatch.Index, ($serverRouteBlock + "`r`n`r`n"))
}

Write-NoBom -Path $serverCjsPath -Text $updatedSrv
(& node --check $serverCjsPath 2>&1) | ForEach-Object { Log-Line ("  " + $_) }
if ($LASTEXITCODE -ne 0) {
    Copy-Item -Path (Join-Path $backupDir "server.cjs") -Destination $serverCjsPath -Force
    Log-Line "[FAIL] node --check server.cjs failed; restored backup." ([ConsoleColor]::Red)
    exit 1
}
Log-Line "  [OK] server.cjs bound to Express 'app' and passed node --check." ([ConsoleColor]::Green)

# ============================================================================
# 3. RESTART PM2 SERVICES & RUN E2E WS (8765) -> PORT 8080 -> LEDGER TEST
# ============================================================================
Log-Line "`n=== 3. RESTART PM2 & RUN E2E WS ($WsPort) -> PORT $AppPort -> LEDGER ===" ([ConsoleColor]::Cyan)
(& pm2 restart aroha-matrix-app aroha-ws-relay --update-env 2>&1) | ForEach-Object { Log-Line ("  " + $_) }
Start-Sleep -Seconds 2

$e2eScript = Join-Path $RepoRoot "scripts\Test-ArohaV35EndToEndAll.ps1"
if (Test-Path $e2eScript) {
    (& powershell.exe -NoProfile -ExecutionPolicy Bypass -File $e2eScript -AppPort $AppPort -WsPort $WsPort 2>&1) | ForEach-Object {
        Log-Line ("  " + $_.ToString())
    }
}

# ============================================================================
# 4. PERSIST PM2 DUMP & ENSURE ROOT journey.html ALIAS EXISTS
# ============================================================================
Log-Line "`n=== 4. SAVE PM2 DUMP & CHECK ROOT journey.html ===" ([ConsoleColor]::Cyan)
(& pm2 save --force 2>&1) | ForEach-Object { Log-Line ("  " + $_) }

$onboardingRoot = Join-Path $RepoRoot "onboarding.html"
$journeyRoot = Join-Path $RepoRoot "journey.html"
if ((Test-Path $onboardingRoot) -and -not (Test-Path $journeyRoot)) {
    $onbText = [System.IO.File]::ReadAllText($onboardingRoot, [System.Text.Encoding]::UTF8)
    Write-NoBom -Path $journeyRoot -Text $onbText
    Log-Line "  Created journey.html at repo root from onboarding.html (matching server.cjs L97 route alias)." ([ConsoleColor]::Green)
} elseif (Test-Path $journeyRoot) {
    Log-Line "  journey.html already exists at repo root."
}

Write-NoBom -Path $reportPath -Text ($out -join "`r`n")
Write-Host ("`nSaved complete live chain report (UTF-8 no BOM): " + $reportPath) -ForegroundColor Green
try {
    Set-Clipboard -Value ($out -join "`r`n")
    Write-Host "Copied report to clipboard." -ForegroundColor Green
} catch {}