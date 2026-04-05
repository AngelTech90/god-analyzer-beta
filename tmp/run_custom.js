const ScanAgent = require('./src/agents/scanAgent');
const StorageSkill = require('./src/skills/storage');

(async () => {
  StorageSkill.init('data/p2p_market.db');
  console.log("Iniciando escaneo de 100k VES en Banesco (NO Verificados) ...");

  // Banesco BUY 100k
  const agentBuy = new ScanAgent({
    url: 'https://p2p.binance.com/en/trade/Banesco/USDT?fiat=VES',
    payment_method: 'Banesco',
    side: 'BUY',
    trade_type: 'NORMAL',
    merchant_filter: 'ALL',
    ves_amount: 100000,
    max_pages: 999
  });
  
  // Banesco SELL 100k
  const agentSell = new ScanAgent({
    url: 'https://p2p.binance.com/en/trade/sell/USDT?fiat=VES&payment=Banesco',
    payment_method: 'Banesco',
    side: 'SELL',
    trade_type: 'NORMAL',
    merchant_filter: 'ALL',
    ves_amount: 100000,
    max_pages: 999
  });

  const [buyRes, sellRes] = await Promise.all([agentBuy.execute(), agentSell.execute()]);

  console.log("\n--- RESULTADOS FINALES ---");
  console.log(`BUY (Compra) 100k VES -> ${buyRes.ads.length} anuncios extraídos | USDT Liquidez: ${buyRes.liquidity.total_usdt}`);
  console.log(`SELL (Venta) 100k VES -> ${sellRes.ads.length} anuncios extraídos | USDT Liquidez: ${sellRes.liquidity.total_usdt}`);
})();
