import fs from "node:fs";
import path from "node:path";

const repoRoot = process.cwd();
const SKIP_DIRS = new Set(["node_modules", ".git", "archive", "_backups", "logs", "test-results", "playwright-report", ".venv", "venv"]);
const CODE_EXTS = new Set([".js", ".mjs", ".cjs", ".html", ".glsl", ".vert", ".frag"]);
const SWIZZLES = ["x", "y", "z", "w"];

function walk(dir, out = []) {
  if (!fs.existsSync(dir)) return out;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (SKIP_DIRS.has(entry.name)) continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(full, out);
    else if (CODE_EXTS.has(path.extname(entry.name).toLowerCase())) out.push(full);
  }
  return out;
}

function stripComments(src) {
  return src.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/[^\n]*/g, "");
}

function componentCount(typeName) {
  const counts = {
    float: 1, int: 1, uint: 1, bool: 1,
    vec2: 2, ivec2: 2, uvec2: 2, bvec2: 2,
    vec3: 3, ivec3: 3, uvec3: 3, bvec3: 3,
    vec4: 4, ivec4: 4, uvec4: 4, bvec4: 4,
  };
  return counts[typeName] || 0;
}

function packIntoThreeVec4s(fields) {
  // 3 vec4 slots = 12 float lanes (48 bytes)
  const slots = [
    { name: "u_aroha0", used: 0, entries: [] },
    { name: "u_aroha1", used: 0, entries: [] },
    { name: "u_aroha2", used: 0, entries: [] },
  ];

  // Pack widest vectors first (vec4 -> vec3 -> vec2 -> scalar) to minimize fragmentation
  const sorted = [...fields].sort((a, b) => b.lanes - a.lanes);
  const overflow = [];

  for (const f of sorted) {
    const target = slots.find((s) => 4 - s.used >= f.lanes);
    if (!target) {
      overflow.push(f);
      continue;
    }
    const startLane = target.used;
    const swizzle = SWIZZLES.slice(startLane, startLane + f.lanes).join("");
    target.entries.push({
      ...f,
      slotName: target.name,
      slotIdx: slots.indexOf(target),
      startLane,
      swizzle,
      floatIndices: Array.from({ length: f.lanes }, (_, k) => slots.indexOf(target) * 4 + startLane + k),
    });
    target.used += f.lanes;
  }
  return { slots, overflow };
}

const files = [...walk(path.join(repoRoot, "public")), ...walk(path.join(repoRoot, "src"))];
const blockRe = /layout\s*\(\s*std140\s*\)\s*uniform\s+([A-Za-z_]\w*)\s*\{([\s\S]*?)\}\s*([A-Za-z_]\w*)?\s*;/g;

let found = 0;
for (const file of files) {
  const raw = fs.readFileSync(file, "utf8");
  const rel = path.relative(repoRoot, file);
  let m;
  while ((m = blockRe.exec(raw)) !== null) {
    found++;
    const blockName = m[1];
    const instanceName = m[3] || "";
    const body = stripComments(m[2]);
    const stmts = body.split(";").map((s) => s.trim()).filter(Boolean);

    const parsed = [];
    const unsupported = [];
    for (const stmt of stmts) {
      const cleaned = stmt.replace(/^(highp|mediump|lowp)\s+/, "");
      const fm = cleaned.match(/^([A-Za-z_]\w*)\s+([A-Za-z_]\w*)(?:\s*\[\s*(\d+)\s*\])?$/);
      if (!fm) {
        unsupported.push(stmt);
        continue;
      }
      const [, typeName, fieldName, arrLen] = fm;
      const lanes = componentCount(typeName);
      if (!lanes || arrLen) {
        unsupported.push(stmt);
        continue;
      }
      parsed.push({ typeName, fieldName, lanes });
    }

    const totalLanes = parsed.reduce((acc, f) => acc + f.lanes, 0);
    console.log(`\n=== ${rel} :: uniform ${blockName} (${totalLanes} scalar lanes) ===`);
    if (unsupported.length) {
      console.log("UNSUPPORTED (arrays/matrices/structs — review manually):", unsupported.join(" | "));
      continue;
    }

    const { slots, overflow } = packIntoThreeVec4s(parsed);
    if (overflow.length) {
      console.log(`OVER_BUDGET: ${totalLanes} lanes cannot fit in 48 bytes (12 floats). Overflow:`, overflow.map((o) => `${o.typeName} ${o.fieldName}`).join(", "));
      continue;
    }

    console.log("\n// 1) Replace your GLSL layout(std140) block + add identifier-preserving macros:");
    console.log(`layout(std140) uniform ${blockName} {`);
    console.log("  vec4 u_aroha0;");
    console.log("  vec4 u_aroha1;");
    console.log("  vec4 u_aroha2;");
    console.log(instanceName ? `} ${instanceName};` : "};");

    const prefix = instanceName ? `${instanceName}.` : "";
    for (const s of slots) {
      for (const e of s.entries) {
        const expr = `${prefix}${e.slotName}.${e.swizzle}`;
        if (e.typeName === "int" || e.typeName === "ivec2" || e.typeName === "ivec3" || e.typeName === "ivec4") {
          console.log(`#define ${e.fieldName} ${e.typeName}(${expr}) // note: cast from float lane`);
        } else if (e.typeName === "uint" || e.typeName === "uvec2" || e.typeName === "uvec3" || e.typeName === "uvec4") {
          console.log(`#define ${e.fieldName} ${e.typeName}(${expr}) // note: cast from float lane`);
        } else if (e.typeName === "bool") {
          console.log(`#define ${e.fieldName} (${expr} > 0.5)`);
        } else {
          console.log(`#define ${e.fieldName} (${expr})`);
        }
      }
    }

    console.log("\n// 2) Exact JS Float32Array(12) upload map (48 bytes):");
    for (const s of slots) {
      for (const e of s.entries) {
        const idxStr = e.floatIndices.length === 1 ? `[${e.floatIndices[0]}]` : `[${e.floatIndices.join(", ")}]`;
        console.log(`// uboData${idxStr} <- ${e.fieldName} (${e.typeName})  [bytes ${e.floatIndices[0] * 4}..${(e.floatIndices[e.floatIndices.length - 1] + 1) * 4 - 1}]`);
      }
    }
  }
}

if (found === 0) {
  console.log("No layout(std140) uniform blocks found in public/ or src/.");
}