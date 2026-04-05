const WhatsappSkill = require('../src/skills/whatsapp');
// Mockeamos la conexión a tu Chrome local porque estoy en un servidor en la nube aislado
WhatsappSkill.connect = async () => {
  console.log("✅ [MOCK] CDP Conectado simulado.");
  return true;
};
WhatsappSkill.enqueueMessage = (msg, group) => {
  console.log(`\n📲 [WHATSAPP MENSAJE -> ${group}]\n${msg}\n`);
};

const GodModeOrchestrator = require('../src/orchestrators/godMode');

(async () => {
  console.log("=== INICIANDO PRUEBA DE FUEGO (GOD MODE) ===");
  const orch = new GodModeOrchestrator();
  
  // Acortamos la lista SOLO para esta prueba rápida de consola (para no chocar con el timeout de 120s)
  orch.targets = [
    { method: 'Banesco', type: 'NORMAL' },
    { method: 'all-payments', type: 'BLOCK' }
  ];
  
  orch.hftSequence = [
    { type: 'BLOCK', method: 'all-payments', groupKey: 'BLOCK_all-payments', buyUrl: 'https://p2p.binance.com/en/trade/blockTrade/buy?fiat=VES&payment=BANK&asset=USDT', sellUrl: 'https://p2p.binance.com/en/trade/blockTrade/sell?fiat=VES&payment=all-payments&asset=USDT' },
    { type: 'NORMAL', method: 'Banesco', groupKey: 'NORMAL_Banesco', buyUrl: 'https://p2p.binance.com/en/trade/Banesco/USDT?fiat=VES', sellUrl: 'https://p2p.binance.com/en/trade/sell/USDT?fiat=VES&payment=Banesco' }
  ];
  
  orch.blockGapLinks = [
    { method: 'all-payments', url: 'https://p2p.binance.com/en/trade/blockTrade/sell?fiat=VES&payment=all-payments&asset=USDT' }
  ];

  // Limitamos a 2 páginas la fase pesada para que alcance a mostrarte la Fase HFT en esta terminal
  orch.config.max_pages = 2;

  // Ejecutamos
  await orch.run();
})();
