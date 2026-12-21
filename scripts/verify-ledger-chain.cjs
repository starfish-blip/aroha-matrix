const fs = require('fs');
const ledgerPath = process.argv[2];

if (!ledgerPath || !fs.existsSync(ledgerPath)) {
  process.stderr.write(`LEDGER_FILE_MISSING: ${ledgerPath || '(unset)'}\n`);
  process.exit(1);
}

const lines = fs.readFileSync(ledgerPath, 'utf8').split(/\r?\n/).filter(Boolean);
let broken = 0;
let prevHash = null;

lines.forEach((line, idx) => {
  const obj = JSON.parse(line);
  const recordedPrev = obj.prevHash ?? obj.previousHash ?? null;
  const currentHash = obj.hash ?? obj.entryHash ?? null;
  if (idx > 0 && prevHash && recordedPrev && recordedPrev !== prevHash) {
    process.stderr.write(`HASH_MISMATCH at line ${idx + 1}\n`);
    broken++;
  }
  prevHash = currentHash || prevHash;
});

process.stdout.write(`LEDGER_TOTAL_ENTRIES=${lines.length} BROKEN_LINKS=${broken}\n`);
if (broken > 0) {
  process.exit(2);
}