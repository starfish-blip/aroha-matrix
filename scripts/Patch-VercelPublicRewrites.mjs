import fs from "node:fs";
import path from "node:path";

const apply = process.argv.includes("--apply");
const repoRoot = process.cwd();
const vercelPath = path.join(repoRoot, "vercel.json");
const publicDir = path.join(repoRoot, "public");

const exists = fs.existsSync(vercelPath);
const raw = exists ? fs.readFileSync(vercelPath, "utf8") : "{}\n";
const cfg = JSON.parse(raw);

console.log("=== CURRENT VERCEL.JSON SUMMARY ===");
console.log("Path            :", vercelPath, exists ? "(exists)" : "(will create)");
console.log("outputDirectory :", cfg.outputDirectory ?? "(unset — root served, /public/* needs rewrites)");
console.log("redirects count :", Array.isArray(cfg.redirects) ? cfg.redirects.length : 0);
console.log("rewrites count  :", Array.isArray(cfg.rewrites) ? cfg.rewrites.length : 0);

if (cfg.outputDirectory === "public") {
  console.log("\nNOTICE: outputDirectory is already 'public'. Rewriting to /public/... would cause 404s.");
  console.log("If routes still 404, verify files exist directly under C:\\dev\\aroha\\aroha-matrix\\public\\.");
  process.exit(0);
}

const desiredRewrites = [
  { source: "/js/:path*", destination: "/public/js/:path*" },
  { source: "/chladni_emergent_stage.html", destination: "/public/chladni_emergent_stage.html" },
  { source: "/phonetic_emergent_wheels.html", destination: "/public/phonetic_emergent_wheels.html" },
  { source: "/checkin.html", destination: "/public/checkin.html" },
  { source: "/sw.js", destination: "/public/sw.js" },
  { source: "/manifest.json", destination: "/public/manifest.json" },
];

const desiredRedirects = [
  { source: "/tab1-checkin", destination: "/checkin.html", permanent: true },
  { source: "/tab1-checkin.html", destination: "/checkin.html", permanent: true },
];

// Verify target files actually exist in public\ before adding static file rewrites
const activeRewrites = desiredRewrites.filter((r) => {
  if (r.source.includes(":path*")) {
    return fs.existsSync(path.join(publicDir, "js"));
  }
  const rel = r.destination.replace(/^\/public\//, "");
  const ok = fs.existsSync(path.join(publicDir, rel));
  if (!ok) console.log(`[SKIP] Target missing on disk: public\\${rel}`);
  return ok;
});

cfg.redirects = Array.isArray(cfg.redirects) ? [...cfg.redirects] : [];
const addedRedirects = [];
for (const redir of desiredRedirects) {
  const present = cfg.redirects.some((r) => r.source === redir.source);
  if (!present) {
    cfg.redirects.push(redir);
    addedRedirects.push(redir);
  }
}

cfg.rewrites = Array.isArray(cfg.rewrites) ? [...cfg.rewrites] : [];
// Keep existing non-catch-all rules first, insert missing specific /public/ rules BEFORE any catch-all /(.*) rule
const catchAllIdx = cfg.rewrites.findIndex((r) =>
  typeof r.source === "string" && /^\/(\(\.\*\)|:path\*|\(\(\?!api\).*\))$/.test(r.source)
);

const addedRewrites = [];
const insertList = [];
for (const rw of activeRewrites) {
  const existing = cfg.rewrites.find((r) => r.source === rw.source);
  if (!existing) {
    insertList.push(rw);
    addedRewrites.push(rw);
  } else if (existing.destination !== rw.destination) {
    console.log(`[CONFLICT] Rewrite for ${rw.source} already points to ${existing.destination} (kept existing).`);
  }
}

if (insertList.length > 0) {
  if (catchAllIdx >= 0) {
    cfg.rewrites.splice(catchAllIdx, 0, ...insertList);
  } else {
    cfg.rewrites.push(...insertList);
  }
}

if (addedRewrites.length === 0 && addedRedirects.length === 0) {
  console.log("\nALREADY_CLEAN: All verified /public/ rewrites and checkin redirects are present.");
  process.exit(0);
}

const indentMatch = raw.match(/\n([ \t]+)"/);
const indent = indentMatch ? indentMatch[1] : "  ";
const eol = raw.includes("\r\n") ? "\r\n" : "\n";
const formatted = JSON.stringify(cfg, null, indent).replace(/\n/g, eol) + eol;

console.log("\n=== PROPOSED ADDITIONS ===");
for (const r of addedRedirects) console.log(`  + redirect : ${r.source} -> ${r.destination}`);
for (const r of addedRewrites) console.log(`  + rewrite  : ${r.source} -> ${r.destination}`);

if (!apply) {
  console.log("\n[DRY RUN] Preview of resulting vercel.json:");
  console.log(formatted);
  console.log("Re-run with --apply to back up to archive\\backups\\ and write vercel.json.");
  process.exit(0);
}

const backupDir = path.join(repoRoot, "archive", "backups");
fs.mkdirSync(backupDir, { recursive: true });
const ts = new Date().toISOString().replace(/[-:T]/g, "").slice(0, 15);
if (exists) {
  const backupPath = path.join(backupDir, `vercel.json.${ts}.bak`);
  fs.copyFileSync(vercelPath, backupPath);
  console.log("Backup saved :", backupPath);
}

fs.writeFileSync(vercelPath, formatted, { encoding: "utf8" });
console.log("Updated      :", vercelPath);