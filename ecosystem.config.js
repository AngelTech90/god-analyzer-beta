module.exports = {
  apps: [{
    name: 'p2p-intelligence',
    script: 'index.js',
    restart_delay: 5000,
    max_restarts: 10,
    log_file: 'logs/pm2.log',
    time: true
  }]
}
