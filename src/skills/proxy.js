const LoggerSkill = require('./logger');

const ProxySkill = {
  // 13 scans: 1 default IP (no proxy) + 12 VPNs
  ports: [1080, 1081, 1082, 1083, 1084, 1085, 1086, 1087, 1088, 1089, 1090, 1091],
  currentIndex: -1, // -1 = default IP (no proxy), 0-11 = VPN ports

  getNextProxy: () => {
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
