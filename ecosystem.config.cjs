module.exports = {
  "apps": [
    {
      "name": "aroha-matrix-app",
      "cwd": "C:\\dev\\aroha\\aroha-matrix",
      "script": "server.cjs",
      "watch": false,
      "windowsHide": true,
      "env": {
        "NODE_ENV": "production",
        "PORT": "3013"
      },
      "out_file": "./logs/pm2-aroha-matrix-app-out.log",
      "error_file": "./logs/pm2-aroha-matrix-app-err.log",
      "merge_logs": true
    },
    {
      "name": "aroha-static-8080",
      "cwd": "C:\\dev\\aroha\\aroha-matrix",
      "script": "scripts/static-server-8080.cjs",
      "watch": false,
      "windowsHide": true,
      "env": {
        "HOST": "127.0.0.1",
        "PORT": "8080"
      },
      "out_file": "./logs/pm2-aroha-static-8080-out.log",
      "error_file": "./logs/pm2-aroha-static-8080-err.log",
      "merge_logs": true
    },
    {
      "name": "aroha-fastapi",
      "cwd": "C:\\dev\\aroha\\aroha-matrix",
      "script": "C:\\dev\\aroha\\aroha-matrix\\venv\\Scripts\\python.exe",
      "args": "-m uvicorn app:app --host 127.0.0.1 --port 8000",
      "interpreter": "none",
      "watch": false,
      "windowsHide": true,
      "out_file": "./logs/pm2-aroha-fastapi-out.log",
      "error_file": "./logs/pm2-aroha-fastapi-err.log",
      "merge_logs": true,
      "env": {
        "PORT": "8000"
      }
    },
    {
      "name": "aroha-chronos-marimo",
      "cwd": "C:\\dev\\aroha\\aroha-matrix",
      "script": "C:\\dev\\aroha\\aroha-matrix\\venv\\Scripts\\python.exe",
      "interpreter": "none",
      "args": [
        "-m",
        "marimo",
        "run",
        "notebooks/chronos_puna_live.py",
        "--host",
        "0.0.0.0",
        "--port",
        "8086",
        "--headless"
      ],
      "env": {}
    },
    {
      "name": "hermes-mesh",
      "script": "C:/dev/mesh-tools/hermes-companion/.venv/Scripts/python.exe",
      "args": "-m handoff.mesh_broker",
      "cwd": "C:/dev/aroha/aroha-matrix",
      "interpreter": "none",
      "autorestart": true,
      "watch": false,
      "env": {}
    },
    {
      "name": "aroha-marimo",
      "cwd": "C:\\Users\\terry\\AppData\\Local\\Temp",
      "script": "C:\\Users\\terry\\AppData\\Local\\Temp\\venv\\Scripts\\python.exe",
      "args": "-m marimo run marimo_vertebrae_sandbox.py --host 0.0.0.0 --port 8085 --headless",
      "interpreter": "none",
      "windowsHide": true,
      "autorestart": true,
      "restart_delay": 3000,
      "max_restarts": 5,
      "watch": false,
      "env": {
        "PYTHONUNBUFFERED": "1"
      }
    }
  ]
};
