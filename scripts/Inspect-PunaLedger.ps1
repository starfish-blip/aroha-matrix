[CmdletBinding()]
param(
    [string]$RepoRoot = "C:\dev\aroha\aroha-matrix",
    [string]$LedgerRelPath = "logs\puna_telemetry_ledger.jsonl",
    [int]$Tail = 0,
    [switch]$CopyToClipboard
)

Set-Location $RepoRoot

$utf8NoBom = New-Object System.Text.UTF8Encoding($false)
$logDir = Join-Path $RepoRoot "logs"
New-Item -ItemType Directory -Path $logDir -Force | Out-Null
$reportPath = Join-Path $logDir ("puna_ledger_inspect_" + (Get-Date -Format "yyyyMMdd_HHmmss") + ".txt")
$out = New-Object System.Collections.Generic.List[string]

function Log-Line {
    param([string]$Text = "", [ConsoleColor]$Color = [ConsoleColor]::Gray)
    $out.Add($Text)
    Write-Host $Text -ForegroundColor $Color
}

Log-Line ("AROHA v35 PUNA ACCOUNTABILITY LEDGER AUDIT - " + (Get-Date -Format "yyyy-MM-dd HH:mm:ss zzz")) ([ConsoleColor]::Green)

$ledgerFull = if ([System.IO.Path]::IsPathRooted($LedgerRelPath)) {
    $LedgerRelPath
} else {
    Join-Path $RepoRoot $LedgerRelPath
}

if (-not (Test-Path $ledgerFull)) {
    Log-Line ("[WARN] Ledger file not found at: " + $ledgerFull) ([ConsoleColor]::Yellow)
    $otherJsonl = Get-ChildItem -Path $logDir -Filter "*.jsonl" -File -ErrorAction SilentlyContinue
    if ($otherJsonl) {
        Log-Line "Available .jsonl files in logs\:" ([ConsoleColor]::Cyan)
        foreach ($f in $otherJsonl) {
            Log-Line ("  - " + $f.FullName + " (" + $f.Length + " bytes)")
        }
    }
    exit 1
}

if (-not (Get-Command node -ErrorAction SilentlyContinue)) {
    Log-Line "[FAIL] node runtime not found on PATH." ([ConsoleColor]::Red)
    exit 1
}

$fi = Get-Item $ledgerFull
$bytes = [System.IO.File]::ReadAllBytes($ledgerFull)
$hasBom = ($bytes.Length -ge 3 -and $bytes[0] -eq 0xEF -and $bytes[1] -eq 0xBB -and $bytes[2] -eq 0xBF)
Log-Line ("File   : " + $ledgerFull) ([ConsoleColor]::Cyan)
Log-Line ("Size   : " + $fi.Length + " bytes | Encoding: " + $(if ($hasBom) { "UTF8-BOM (FLAGGED)" } else { "UTF8-NO-BOM" }) + " | Modified: " + $fi.LastWriteTime.ToString("yyyy-MM-dd HH:mm:ss"))
Log-Line ""

$nodeLines = @(
    'const fs = require("node:fs");',
    'const crypto = require("node:crypto");',
    '',
    'const ledgerPath = process.argv[2];',
    'const tailCount = Number(process.argv[3] || 0);',
    'const GENESIS_HASH = "0".repeat(64);',
    '',
    'function stableStringify(value) {',
    '  if (value === null || typeof value !== "object") {',
    '    return JSON.stringify(value);',
    '  }',
    '  if (Array.isArray(value)) {',
    '    return "[" + value.map((item) => stableStringify(item)).join(",") + "]";',
    '  }',
    '  const keys = Object.keys(value).sort();',
    '  return "{" + keys.filter((k) => value[k] !== undefined).map((k) => JSON.stringify(k) + ":" + stableStringify(value[k])).join(",") + "}";',
    '}',
    '',
    'function computeRecordHash(record) {',
    '  const { recordHash, ...unsigned } = record;',
    '  return crypto.createHash("sha256").update(stableStringify(unsigned), "utf8").digest("hex");',
    '}',
    '',
    'function computeLedgerEntryHash(entry) {',
    '  const payload = {',
    '    seq: entry.seq,',
    '    recordedAt: entry.recordedAt,',
    '    checkpointId: entry.checkpointId,',
    '    actor: entry.actor,',
    '    fromState: entry.fromState,',
    '    toState: entry.toState,',
    '    outcome: entry.outcome,',
    '    allowed: entry.allowed,',
    '    evidenceId: entry.evidenceId,',
    '    evidenceDigest: entry.evidenceDigest,',
    '    reasons: entry.reasons,',
    '    prevHash: entry.prevHash,',
    '  };',
    '  if (entry.changeRecord !== undefined) {',
    '    payload.changeRecord = entry.changeRecord;',
    '  }',
    '  return crypto.createHash("sha256").update(JSON.stringify(payload), "utf8").digest("hex");',
    '}',
    '',
    'const raw = fs.readFileSync(ledgerPath, "utf8").replace(/^\uFEFF/, "");',
    'const lines = raw.split(/\r?\n/).map((l) => l.trim()).filter((l) => l.length > 0);',
    '',
    'if (lines.length === 0) {',
    '  console.log("[INFO] Ledger file is empty (0 entries, headHash = GENESIS).");',
    '  process.exit(0);',
    '}',
    '',
    'let expectedPrevHash = GENESIS_HASH;',
    'let allValid = true;',
    'const counts = { APPROVED: 0, REJECTED: 0, QUARANTINED: 0 };',
    'const parsedRows = [];',
    '',
    'for (let i = 0; i < lines.length; i += 1) {',
    '  const lineNo = i + 1;',
    '  let entry;',
    '  try {',
    '    entry = JSON.parse(lines[i]);',
    '  } catch (err) {',
    '    console.log(`[FAIL] Line ${lineNo}: MALFORMED_JSONL_LINE (${err.message})`);',
    '    allValid = false;',
    '    break;',
    '  }',
    '',
    '  const issues = [];',
    '  if (entry.seq !== lineNo) {',
    '    issues.push(`SEQUENCE_MISMATCH (expected ${lineNo}, got ${entry.seq})`);',
    '  }',
    '  if (entry.prevHash !== expectedPrevHash) {',
    '    issues.push(`PREV_HASH_BROKEN (expected ${expectedPrevHash.slice(0, 12)}..., got ${String(entry.prevHash).slice(0, 12)}...)`);',
    '  }',
    '  const expectedEntryHash = computeLedgerEntryHash(entry);',
    '  if (entry.entryHash !== expectedEntryHash) {',
    '    issues.push(`ENTRY_HASH_TAMPERED (expected ${expectedEntryHash.slice(0, 12)}..., got ${String(entry.entryHash).slice(0, 12)}...)`);',
    '  }',
    '  if (entry.changeRecord !== undefined) {',
    '    const expectedRecHash = computeRecordHash(entry.changeRecord);',
    '    if (entry.changeRecord.recordHash !== expectedRecHash) {',
    '      issues.push(`CHANGE_RECORD_HASH_TAMPERED (expected ${expectedRecHash.slice(0, 12)}..., got ${String(entry.changeRecord.recordHash).slice(0, 12)}...)`);',
    '    }',
    '  }',
    '',
    '  if (issues.length > 0) {',
    '    allValid = false;',
    '  }',
    '  if (counts[entry.outcome] !== undefined) {',
    '    counts[entry.outcome] += 1;',
    '  }',
    '  parsedRows.push({ entry, issues });',
    '  expectedPrevHash = entry.entryHash;',
    '}',
    '',
    'const startIdx = tailCount > 0 && tailCount < parsedRows.length ? parsedRows.length - tailCount : 0;',
    'if (startIdx > 0) {',
    '  console.log(`Showing last ${tailCount} of ${parsedRows.length} verified entries:\\n`);',
    '}',
    '',
    'for (let i = startIdx; i < parsedRows.length; i += 1) {',
    '  const { entry, issues } = parsedRows[i];',
    '  const statusTag = issues.length === 0 ? "[OK]" : "[TAMPERED]";',
    '  const rec = entry.changeRecord;',
    '  console.log(`${statusTag} Seq #${entry.seq} | ${entry.recordedAt} | ${entry.outcome} (allowed=${entry.allowed})`);',
    '  console.log(`     Checkpoint : ${entry.checkpointId} | Actor: ${entry.actor} | Transition: ${entry.fromState} -> ${entry.toState}`);',
    '  console.log(`     Evidence   : id=${entry.evidenceId || "<none>"} | digest=${String(entry.evidenceDigest || "").slice(0, 16)}...`);',
    '  if (Array.isArray(entry.reasons) && entry.reasons.length > 0) {',
    '    console.log(`     Reasons    : ${entry.reasons.join(", ")}`);',
    '  }',
    '  if (rec) {',
    '    console.log(`     ChangeRec  : ${rec.outcome} | ${rec.recordId} | ${rec.diffSummary}`);',
    '    console.log(`     RecHash    : ${rec.recordHash}`);',
    '  }',
    '  console.log(`     PrevHash   : ${entry.prevHash}`);',
    '  console.log(`     EntryHash  : ${entry.entryHash}`);',
    '  for (const iss of issues) {',
    '    console.log(`     [ERROR]    : ${iss}`);',
    '  }',
    '  console.log("");',
    '}',
    '',
    'const headHash = parsedRows.length > 0 ? parsedRows[parsedRows.length - 1].entry.entryHash : GENESIS_HASH;',
    'console.log("=== CHAIN SUMMARY ===");',
    'console.log(`Total Entries : ${parsedRows.length} (APPROVED=${counts.APPROVED}, QUARANTINED=${counts.QUARANTINED}, REJECTED=${counts.REJECTED})`);',
    'console.log(`Head Hash     : ${headHash}`);',
    'if (allValid) {',
    '  console.log("[PASS] PunaAccountabilityLedger SHA-256 chain & embedded PunaChangeRecord digests verified intact.");',
    '  process.exit(0);',
    '} else {',
    '  console.log("[FAIL] Ledger integrity verification failed.");',
    '  process.exit(1);',
    '}'
)

$tmpJs = Join-Path $env:TEMP ("inspect_puna_ledger_" + [guid]::NewGuid().ToString("N") + ".cjs")
[System.IO.File]::WriteAllText($tmpJs, ($nodeLines -join "`n"), $utf8NoBom)

$nodeExit = 1
try {
    (& node $tmpJs $ledgerFull $Tail 2>&1) | ForEach-Object {
        $text = $_.ToString()
        $color = if ($text -match '^\[(PASS|OK)\]') {
            [ConsoleColor]::Green
        } elseif ($text -match '^\[(FAIL|TAMPERED)\]' -or $text -match '^\s+\[ERROR\]') {
            [ConsoleColor]::Red
        } elseif ($text -match '^=== ') {
            [ConsoleColor]::Cyan
        } else {
            [ConsoleColor]::Gray
        }
        Log-Line $text $color
    }
    $nodeExit = $LASTEXITCODE
} finally {
    Remove-Item -Path $tmpJs -Force -ErrorAction SilentlyContinue
}

[System.IO.File]::WriteAllText($reportPath, ($out -join "`r`n"), $utf8NoBom)
Write-Host ("Saved ledger inspection report (UTF-8 no BOM): " + $reportPath) -ForegroundColor Green

if ($CopyToClipboard) {
    try {
        Set-Clipboard -Value ($out -join "`r`n")
        Write-Host "Copied report to clipboard." -ForegroundColor Green
    } catch {}
}

exit $nodeExit