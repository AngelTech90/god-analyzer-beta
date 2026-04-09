const LoggerSkill = require('./logger');

const ProxySkill = {
  // Puertos expuestos por el script multi-vpn-proxy.sh del usuario
  ports: [1080, 1081, 1082, 1083, 1084, 1085, 1086, 1087, 1088, 1089, 1090, 1091],
  currentIndex: -1, // Empieza en -1 para usar la IP local principal en el primer ciclo

  getNextProxy: () => {
    ProxySkill.currentIndex++;
    if (ProxySkill.currentIndex >= ProxySkill.ports.length) {
      LoggerSkill.warn("[ProxySkill] Se han agotado todos los nodos VPN. Reiniciando ciclo de proxies desde el inicio.");
      ProxySkill.currentIndex = 0;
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
