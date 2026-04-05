const BrowserSkill = require('./src/skills/browser');
const ScrapeSkill = require('./src/skills/scrape');
const NavigateSkill = require('./src/skills/navigate');
const ConversionSkill = require('./src/skills/conversion');
const FeeSkill = require('./src/skills/fee');
const LiquiditySkill = require('./src/skills/liquidity');
const ScanAgent = require('./src/agents/scanAgent');
const pLimit = require('p-limit');

(async () => {
  console.log("🚀 [1] Obteniendo precio base actual de Banesco (Concurrencia 8)...");
  const { browser, page } = await BrowserSkill.launch();
  await NavigateSkill.goto(page, 'https://p2p.binance.com/en/trade/Banesco/USDT?fiat=VES');
  const { ads } = await ScrapeSkill.extractPage(page);
  await BrowserSkill.close(browser);

  if(!ads || ads.length === 0) { console.log("Fallo al obtener precio base."); process.exit(1); }
  const bestPrice = Math.min(...ads.map(a => a.price_ves).filter(p => p > 0));
  
  const rawVes = ConversionSkill.convertUsdtToVes(275, bestPrice);
  const snappedVes = ConversionSkill.snapToGrid50k(rawVes);
  const sellLimitVes = ConversionSkill.calculateStandardLimit(snappedVes, bestPrice);
  
  console.log(`[2] Capital: 275 USDT -> ${rawVes.toFixed(2)} VES`);
  console.log(`[3] Grid (Filtro Compra): ${snappedVes} VES | Filtro Venta (Cap/20): ${sellLimitVes} VES`);

  require('./src/skills/storage').init('data/p2p_market.db');
  const limit = pLimit(8); // CONCURRENCIA 8 MAXIMIZADA

  const jobs = [
    limit(() => new ScanAgent({ url: 'https://p2p.binance.com/en/trade/Banesco/USDT?fiat=VES', payment_method: 'Banesco', side: 'BUY', trade_type: 'NORMAL', merchant_filter: 'VERIFIED', ves_amount: snappedVes, max_pages: 3 }).execute()),
    limit(() => new ScanAgent({ url: 'https://p2p.binance.com/en/trade/Banesco/USDT?fiat=VES', payment_method: 'Banesco', side: 'BUY', trade_type: 'NORMAL', merchant_filter: 'ALL', ves_amount: snappedVes, max_pages: 3 }).execute()),
    limit(() => new ScanAgent({ url: 'https://p2p.binance.com/en/trade/sell/USDT?fiat=VES&payment=Banesco', payment_method: 'Banesco', side: 'SELL', trade_type: 'NORMAL', merchant_filter: 'VERIFIED', ves_amount: sellLimitVes, max_pages: 3 }).execute()),
    limit(() => new ScanAgent({ url: 'https://p2p.binance.com/en/trade/sell/USDT?fiat=VES&payment=Banesco', payment_method: 'Banesco', side: 'SELL', trade_type: 'NORMAL', merchant_filter: 'ALL', ves_amount: sellLimitVes, max_pages: 3 }).execute())
  ];

  const results = await Promise.all(jobs);
  
  let buyAds = [];
  let sellAds = [];
  results.filter(r => r.config.side === 'BUY').forEach(r => buyAds.push(...r.ads));
  results.filter(r => r.config.side === 'SELL').forEach(r => sellAds.push(...r.ads));

  const buyMetrics = LiquiditySkill.compute(buyAds);
  const sellMetrics = LiquiditySkill.compute(sellAds);
  const direction = LiquiditySkill.direction(buyMetrics, sellMetrics);

  console.log(`\n[4] TENDENCIA DEL MERCADO: ${direction.direction}`);
  console.log(`    Oferta (BUY Page): ${direction.offer_usdt} USDT | Demanda (SELL Page): ${direction.demand_usdt} USDT`);

  if(buyAds.length === 0 || sellAds.length === 0) {
    console.log(`\n❌ No hay anuncios disponibles para calcular la brecha.`);
    process.exit(1);
  }

  // Filtrar que cumplan los límites
  const validBuyAds = buyAds.filter(a => a.max_limit_ves >= snappedVes && a.min_limit_ves <= snappedVes);
  const validSellAds = sellAds.filter(a => a.max_limit_ves >= sellLimitVes && a.min_limit_ves <= sellLimitVes);

  if(!validBuyAds.length || !validSellAds.length) {
    console.log(`\n❌ Faltan anuncios que cubran los límites de capital.`);
    process.exit(1);
  }

  const makerSellPrice = Math.min(...validBuyAds.map(a => a.price_ves).filter(p => p > 0));
  const makerBuyPrice = Math.max(...validSellAds.map(a => a.price_ves).filter(p => p > 0));

  console.log(`\n[5] CÁLCULO DE PROFIT (Ciclo Normal)`);
  console.log(`    Nuestra Venta a Takers (BUY Page): ${makerSellPrice} VES`);
  console.log(`    Nuestra Compra a Takers (SELL Page): ${makerBuyPrice} VES`);
  
  const profit = FeeSkill.standardProfit(makerSellPrice, makerBuyPrice, 275);
  
  if (profit.net_profit_pct >= 0.25) {
    console.log(`    ✅ ¡PROFIT ENCONTRADO! Ganancia Neta: ${profit.net_profit_pct}% (${profit.net_profit_ves} VES)`);
  } else {
    console.log(`    ❌ NO HAY PROFIT DE 0.25%.`);
    console.log(`       Brecha Actual: ${profit.net_profit_pct}% (${profit.net_profit_ves} VES)`);
  }
  process.exit(0);
})();
