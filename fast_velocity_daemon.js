const FastScanAgent = require('./src/agents/fastScanAgent');
const StorageSkill = require('./src/skills/storage');

console.log("🚀 Starting Dual-Sided Fast Velocity Scanners (5s Interval)");
StorageSkill.init('data/p2p_market.db');

const agentBuy = new FastScanAgent({
  url: 'https://p2p.binance.com/en/trade/Banesco/USDT?fiat=VES',
  payment_method: 'Banesco',
  side: 'BUY'
});

const agentSell = new FastScanAgent({
  url: 'https://p2p.binance.com/en/trade/sell/USDT?fiat=VES&payment=Banesco',
  payment_method: 'Banesco',
  side: 'SELL'
});

agentBuy.runContinuousLoop();
agentSell.runContinuousLoop();
