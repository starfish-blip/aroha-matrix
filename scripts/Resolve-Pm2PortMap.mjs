import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { execSync } from "node:child_process";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const apply = process.argv.includes("--apply");
const repoRoot = process.cwd();
const ecoPath = path.join(repoRoot, "ecosystem.config.cjs");

function loadCjs(code, tag) {
  const tmp = path.join(os.tmpdir(), `aroha_pm2_${tag}_${Date.now()}.cjs`);
  fs.writeFileSync(tmp, code, "utf8");
  try {
    delete require.cache[require.resolve(tmp)];
    return require(tmp);
  } finally {
    fs.rmSync(tmp, { force: true });
  }
}

const curApps = [...(loadCjs(fs.readFileSync(ecoPath, "utf8"), "cur")?.apps || [])];
let prevApps = [];
try {
  const prevRaw = execSync("git show 3e59a50:ecosystem.config.cjs", { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
  prevApps = loadCjs(prevRaw, "prev")?.apps || [];
} catch {
  // No prior ecosystem.config.cjs in 3e59a50
}

const byName = new Map(curApps.map((a) => [a.name, structuredClone(a)]));
for (const oldApp of prevApps) {
  if (oldApp?.name && !byName.has(oldApp.name)) {
    byName.set(oldApp.name, structuredClone(oldApp));
  }
}

const LOCKED_PORTS = {
  "aroha-matrix-app": "3013",
  "aroha-static-8080": "8080",
  "aroha-fastapi": "8000",
  "aroha-ws-relay": "8765",
};

const normalized = [];
for (const [name, app] of byName.entries()) {
  app.env = app.env || {};
  const targetPort = LOCKED_PORTS[name];
  if (targetPort) {
    app.env.PORT = targetPort;
    if (name === "aroha-ws-relay") {
      app.env.WS_PORT = targetPort;
      if (typeof app.args === "string") {
        app.args = app.args.replace(/--port[\s=]+\d+/, `--port ${targetPort}`);
      }
    }
    if (name === "aroha-fastapi" && typeof app.args === "string") {
      app.args = app.args.replace(/--port[\s=]+\d+/, `--port ${targetPort}`);
    }
  }
  normalized.push(app);
}

console.log("=== RESOLVED PM2 PORT MAP ===");
for (const a of normalized) {
  console.log(`  ${a.name.padEnd(20)} -> PORT=${a.env?.PORT || "(unset)"} | script=${a.script} | args=${a.args || ""}`);
}

const out = `module.exports = ${JSON.stringify({ apps: normalized }, null, 2)};\n`;
if (!apply) {
  console.log("\n[DRY RUN] Re-run with --apply to write ecosystem.config.cjs.");
  process.exit(0);
}

const bakDir = path.join(repoRoot, "archive", "backups");
fs.mkdirSync(bakDir, { recursive: true });
const ts = new Date().toISOString().replace(/[-:T]/g, "").slice(0, 15);
fs.copyFileSync(ecoPath, path.join(bakDir, `ecosystem.config.cjs.ports.${ts}.bak`));
fs.writeFileSync(ecoPath, out, "utf8");
console.log("Wrote collision-free ecosystem.config.cjs.");