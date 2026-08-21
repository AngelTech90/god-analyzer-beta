const fs = require('fs');
const path = require('path');
const LoggerSkill = require('./logger');

// Proxy rotation can be disabled via config ("proxy_enabled": false).
// When disabled, getNextProxy() always returns null (direct connection).
let proxyEnabled = true;
try {
  const settings = JSON.parse(fs.readFileSync(path.resolve(__dirname, '../../config/settings.json'), 'utf-8'));
  if (settings.proxy_enabled === false) {
    proxyEnabled = false;
    LoggerSkill.info('[ProxySkill] Proxy rotation DISABLED by config (proxy_enabled: false). Using direct IP.');
  }
} catch (e) {
  LoggerSkill.warn('[ProxySkill] Could not read settings.json, proxy rotation stays enabled.');
}

const ProxySkill = {
  // 13 scans: 1 default IP (no proxy) + 12 VPNs
  ports: [1080, 1081, 1082, 1083, 1084, 1085, 1086, 1087, 1088, 1089, 1090, 1091],
  currentIndex: -1, // -1 = default IP (no proxy), 0-11 = VPN ports

  getNextProxy: () => {
    if (!proxyEnabled) return null;
    ProxySkill.currentIndex++;
    if (ProxySkill.currentIndex >= ProxySkill.ports.length) {
      LoggerSkill.warn("[ProxySkill] Cycle complete (13 IPs). Resetting to default IP.");
      ProxySkill.currentIndex = -1;
    }
    if (ProxySkill.currentIndex === -1) {
      return null; // Default IP, no proxy
    }
    const port = ProxySkill.ports[ProxySkill.currentIndex];
    return `socks5://127.0.0.1:${port}`;
  },

  getCurrentProxy: () => {
    if (ProxySkill.currentIndex === -1) return null;
    return `socks5://127.0.0.1:${ProxySkill.ports[ProxySkill.currentIndex]}`;
  }
};

module.exports = ProxySkill;
