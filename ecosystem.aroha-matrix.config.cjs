module.exports = {
  apps: [
    {
      name: 'aroha-matrix',
      cwd: 'C:\\\\Users\\\\terry\\\\aroha-matrix',
      script: 'C:\\\\Users\\\\terry\\\\aroha-matrix\\\\server.cjs',
      watch: false,
      autorestart: true,
      restart_delay: 1500,
      max_restarts: 15,
      max_memory_restart: '512M',
      env: {
        NODE_ENV: 'production',
        PORT: '3013'
      }
    }
  ]
};
