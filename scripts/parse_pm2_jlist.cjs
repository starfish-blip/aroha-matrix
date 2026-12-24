// Safe PM2 jlist extractor for Windows PowerShell 5.1 (avoids case-insensitive key collisions)
const fs = require('fs');
const targetName = process.argv[2] || '';
const raw = fs.readFileSync(0, 'utf8');
const start = raw.indexOf('[');
const end = raw.lastIndexOf(']');
if (start === -1 || end === -1 || end <= start) {
  process.stdout.write('null');
  process.exit(0);
}
const list = JSON.parse(raw.slice(start, end + 1));
const slim = list.map((p) => {
  const env = p.pm2_env || {};
  return {
    name: p.name || '',
    pid: Number(p.pid || 0),
    status: env.status || '',
    pm_exec_path: env.pm_exec_path || '',
    exec_interpreter: env.exec_interpreter || '',
    pm_cwd: env.pm_cwd || '',
    args: Array.isArray(env.args) ? env.args : [],
    host: env.HOST || '',
    port: env.PORT ? String(env.PORT) : ''
  };
});
const out = targetName ? (slim.find((p) => p.name === targetName) || null) : slim;
process.stdout.write(JSON.stringify(out));