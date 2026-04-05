const FastScanAgent = require('./src/agents/fastScanAgent');
const StorageSkill = require('./src/skills/storage');

console.log("🛠️  AUDITING: Starting FastScanAgent (5s interval) on Banesco SELL Page 1");

StorageSkill.init('data/p2p_market.db');

const agent = new FastScanAgent({
  url: 'https://p2p.binance.com/en/trade/sell/USDT?fiat=VES&payment=Banesco',
  payment_method: 'Banesco',
  side: 'SELL'
});

agent.runContinuousLoop();

// Let it run for 60 seconds to catch a few 5-second ticks
setTimeout(() => {
  console.log("\n✅ Audit complete. Closing script.");
  process.exit(0);
}, 60000);
