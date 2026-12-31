module.exports = {
  apps: [
    {
      name: "aroha-matrix-app",
      cwd: "C:\\dev\\aroha\\aroha-matrix",
      script: "server.cjs",
      watch: false,
      windowsHide: true,
      env: {
        NODE_ENV: "production",
        PORT: "3013",
      },
      out_file: "./logs/pm2-aroha-matrix-app-out.log",
      error_file: "./logs/pm2-aroha-matrix-app-err.log",
      merge_logs: true,
    },
    {
      name: "aroha-static-8080",
      cwd: "C:\\dev\\aroha\\aroha-matrix",
      script: "scripts/static-server-8080.cjs",
      watch: false,
      windowsHide: true,
      env: {
        HOST: "127.0.0.1",
        PORT: "8080",
      },
      out_file: "./logs/pm2-aroha-static-8080-out.log",
      error_file: "./logs/pm2-aroha-static-8080-err.log",
      merge_logs: true,
    },
    {
      name: "aroha-fastapi",
      cwd: "C:\\dev\\aroha\\aroha-matrix",
      script: "C:\\dev\\aroha\\aroha-matrix\\venv\\Scripts\\python.exe",
      args: "-m uvicorn app:app --host 127.0.0.1 --port 8000",
      interpreter: "none",
      watch: false,
      windowsHide: true,
      out_file: "./logs/pm2-aroha-fastapi-out.log",
      error_file: "./logs/pm2-aroha-fastapi-err.log",
      merge_logs: true,
    },
  ],
};