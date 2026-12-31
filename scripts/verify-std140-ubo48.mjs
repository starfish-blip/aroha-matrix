import fs from "node:fs";
import path from "node:path";

const repoRoot = process.cwd();
const TARGET_BYTES = 48;
const TARGET_FLOATS = 12;

const SKIP_DIRS = new Set(["node_modules", ".git", "archive", "_backups", "logs", "test-results", "playwright-report", ".venv", "venv"]);
const CODE_EXTS = new Set([".js", ".mjs", ".cjs", ".html", ".glsl", ".vert", ".frag"]);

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

function std140TypeLayout(glslType, arrayLen) {
  const map = {
    float: { align: 4, size: 4 },
    int: { align: 4, size: 4 },
    uint: { align: 4, size: 4 },
    bool: { align: 4, size: 4 },
    vec2: { align: 8, size: 8 },
    ivec2: { align: 8, size: 8 },
    uvec2: { align: 8, size: 8 },
    bvec2: { align: 8, size: 8 },
    vec3: { align: 16, size: 12 },
    ivec3: { align: 16, size: 12 },
    uvec3: { align: 16, size: 12 },
    bvec3: { align: 16, size: 12 },
    vec4: { align: 16, size: 16 },
    ivec4: { align: 16, size: 16 },
    uvec4: { align: 16, size: 16 },
    bvec4: { align: 16, size: 16 },
    mat2: { align: 16, size: 32 },
    mat3: { align: 16, size: 48 },
    mat4: { align: 16, size: 64 },
  };
  const base = map[glslType];
  if (!base) return null;
  if (arrayLen && arrayLen > 0) {
    const stride = Math.ceil(base.size / 16) * 16;
    return { align: 16, size: stride * arrayLen, isArray: true, stride };
  }
  return { ...base, isArray: false };
}

function roundUp(val, align) {
  return Math.ceil(val / align) * align;
}

function stripComments(src) {
  return src.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/[^\n]*/g, "");
}

const files = [...walk(path.join(repoRoot, "public")), ...walk(path.join(repoRoot, "src"))];
let uboBlocksFound = 0;
let failures = 0;

console.log("=== [1] GLSL layout(std140) UNIFORM BLOCK AUDIT ===");
const blockRe = /layout\s*\(\s*std140\s*\)\s*uniform\s+([A-Za-z_]\w*)\s*\{([\s\S]*?)\}\s*([A-Za-z_]\w*)?\s*;/g;

for (const file of files) {
  const raw = fs.readFileSync(file, "utf8");
  const rel = path.relative(repoRoot, file);
  let m;
  while ((m = blockRe.exec(raw)) !== null) {
    uboBlocksFound++;
    const blockName = m[1];
    const body = stripComments(m[2]);
    const stmts = body.split(";").map((s) => s.trim()).filter(Boolean);

    let offset = 0;
    const fields = [];
    let unknownType = false;

    for (const stmt of stmts) {
      const cleaned = stmt.replace(/^(highp|mediump|lowp)\s+/, "");
      const fMatch = cleaned.match(/^([A-Za-z_]\w*)\s+([A-Za-z_]\w*)(?:\s*\[\s*(\d+)\s*\])?$/);
      if (!fMatch) {
        fields.push({ raw: stmt, warning: "UNPARSED_FIELD" });
        unknownType = true;
        continue;
      }
      const [, typeName, fieldName, arrStr] = fMatch;
      const arrLen = arrStr ? Number(arrStr) : 0;
      const layout = std140TypeLayout(typeName, arrLen);
      if (!layout) {
        fields.push({ raw: stmt, warning: `UNKNOWN_TYPE:${typeName}` });
        unknownType = true;
        continue;
      }
      const alignedOffset = roundUp(offset, layout.align);
      const paddingAdded = alignedOffset - offset;
      fields.push({
        field: arrLen ? `${typeName} ${fieldName}[${arrLen}]` : `${typeName} ${fieldName}`,
        offset: alignedOffset,
        size: layout.size,
        floatIndex: alignedOffset / 4,
        paddingBefore: paddingAdded,
      });
      offset = alignedOffset + layout.size;
    }

    const totalBytes = roundUp(offset, 16);
    const totalFloats = totalBytes / 4;
    const status = !unknownType && totalBytes === TARGET_BYTES ? "PASS" : "WARN/FAIL";
    if (status !== "PASS") failures++;

    console.log(`\n[${status}] ${rel} :: uniform ${blockName} -> ${totalBytes} bytes (${totalFloats} floats, expected ${TARGET_BYTES} bytes)`);
    for (const f of fields) {
      if (f.warning) {
        console.log(`   ! ${f.raw} (${f.warning})`);
      } else {
        const padNote = f.paddingBefore > 0 ? `  [+${f.paddingBefore}B std140 pad]` : "";
        console.log(`   byte ${String(f.offset).padStart(2, " ")}..${String(f.offset + f.size - 1).padStart(2, " ")} (float[${String(f.floatIndex).padStart(2, " ")}]) : ${f.field}${padNote}`);
      }
    }
  }
}

if (uboBlocksFound === 0) {
  console.log("No layout(std140) uniform blocks matched in public/ or src/.");
}

console.log("\n=== [2] JS UBO BUFFER & Float32Array SIZE CHECK ===");
let jsMatches = 0;
for (const file of files) {
  const raw = fs.readFileSync(file, "utf8");
  if (!/UNIFORM_BUFFER|uniformBlockBinding|bindBufferBase/.test(raw)) continue;
  const rel = path.relative(repoRoot, file);
  const lines = raw.split(/\r?\n/);
  lines.forEach((line, idx) => {
    if (/UNIFORM_BUFFER|uniformBlockBinding|bindBufferBase|Float32Array\s*\(\s*\d+\s*\)|ArrayBuffer\s*\(\s*\d+\s*\)|byteLength/.test(line)) {
      jsMatches++;
      let flag = "";
      const f32 = line.match(/Float32Array\s*\(\s*(\d+)\s*\)/);
      if (f32 && Number(f32[1]) !== TARGET_FLOATS) {
        flag = `  <-- CHECK: ${f32[1]} floats (${Number(f32[1]) * 4} bytes != ${TARGET_BYTES})`;
      }
      const ab = line.match(/ArrayBuffer\s*\(\s*(\d+)\s*\)/);
      if (ab && Number(ab[1]) !== TARGET_BYTES) {
        flag = `  <-- CHECK: ${ab[1]} bytes != ${TARGET_BYTES}`;
      }
      console.log(`${rel}:${idx + 1}: ${line.trim()}${flag}`);
    }
  });
}

if (jsMatches === 0) {
  console.log("No WebGL2 UNIFORM_BUFFER references found in public/ or src/.");
}

console.log(`\nSummary: blocks=${uboBlocksFound}, failures=${failures}`);
process.exit(failures > 0 ? 1 : 0);