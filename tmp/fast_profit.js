const BrowserSkill = require('./src/skills/browser');
const ScrapeSkill = require('./src/skills/scrape');
const NavigateSkill = require('./src/skills/navigate');
const ConversionSkill = require('./src/skills/conversion');
const LiquiditySkill = require('./src/skills/liquidity');
const ScanAgent = require('./src/agents/scanAgent');

(async () => {
  console.log("[1] Obteniendo precio base actual de Banesco...");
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
  console.log(`[3] Grid (Filtro BUY): ${snappedVes} VES | Filtro SELL (Cap/20): ${sellLimitVes} VES`);
  console.log(`[4] Iniciando escaneo total de liquidez con filtros aplicados...`);

  // Force DB init just in case ScanAgent needs it
  require('./src/skills/storage').init('data/p2p_market.db');

  const agentBuy = new ScanAgent({
    url: 'https://p2p.binance.com/en/trade/Banesco/USDT?fiat=VES',
    payment_method: 'Banesco',
    side: 'BUY',
    trade_type: 'NORMAL',
    merchant_filter: 'ALL',
    ves_amount: snappedVes,
    max_pages: 999
  });

  const agentSell = new ScanAgent({
    url: 'https://p2p.binance.com/en/trade/sell/USDT?fiat=VES&payment=Banesco',
    payment_method: 'Banesco',
    side: 'SELL',
    trade_type: 'NORMAL',
    merchant_filter: 'ALL',
    ves_amount: sellLimitVes,
    max_pages: 999
  });

  const [buyRes, sellRes] = await Promise.all([agentBuy.execute(), agentSell.execute()]);
  
  // Market Direction
  const direction = LiquiditySkill.direction(buyRes.liquidity, sellRes.liquidity);
  console.log(`\n[5] TENDENCIA DEL MERCADO: ${direction.direction}`);
  console.log(`    Oferta (Nosotros compramos - SELL Page): ${direction.demand_usdt} USDT`);
  console.log(`    Demanda (Nosotros vendemos - BUY Page): ${direction.offer_usdt} USDT`);
  console.log(`    Desbalance: ${direction.imbalance_pct}%`);

  if(buyRes.ads.length === 0 || sellRes.ads.length === 0) {
    console.log(`\n❌ ERROR: No se encontraron anuncios con esos límites para calcular la brecha.`);
    process.exit(1);
  }

  // We sell USDT on the BUY page to Takers. We want the lowest price.
  const makerSellPrice = Math.min(...buyRes.ads.map(a => a.price_ves).filter(p => p > 0));
  // We buy USDT on the SELL page from Takers. We want the highest price.
  const makerBuyPrice = Math.max(...sellRes.ads.map(a => a.price_ves).filter(p => p > 0));

  console.log(`\n[6] CÁLCULO DE PROFIT (Ciclo Normal)`);
  console.log(`    Vendemos 275 USDT a: ${makerSellPrice} VES (BUY Page)`);
  console.log(`    Compramos USDT a: ${makerBuyPrice} VES (SELL Page)`);
  
  // Math
  const feeRate = 0.0025; // 0.25% maker fee
  const usdtToSell = 275;
  const usdtFeeSell = usdtToSell * feeRate;
  const usdtDelivered = usdtToSell - usdtFeeSell;
  const vesReceived = usdtToSell * makerSellPrice; 
  // Wait, if you sell 275 USDT, Binance deducts 275 + fee from your spot wallet, or deducts fee from 275. 
  // Actually, maker sells crypto -> pays fee in crypto.
  // Maker buys crypto -> pays fee in crypto.
  
  // Let's assume we sell exactly 275 USDT. We receive 275 * makerSellPrice in fiat.
  // We pay 275 * 0.0025 = 0.6875 USDT in fees. Net USDT lost = 275.6875.
  // Then we take `vesReceived` and buy USDT at `makerBuyPrice`.
  // We receive `vesReceived / makerBuyPrice` in USDT.
  // We pay 0.25% fee on that bought USDT. Net USDT gained = (vesReceived / makerBuyPrice) * (1 - 0.0025).
  // Total profit = Net USDT gained - Net USDT lost.
  
  const vesCapital = 275 * makerSellPrice;
  const usdtSpentTotal = 275 * (1 + feeRate);
  const usdtBoughtTotal = (vesCapital / makerBuyPrice) * (1 - feeRate);
  
  const netProfitUsdt = usdtBoughtTotal - usdtSpentTotal;
  const netProfitPct = (netProfitUsdt / usdtSpentTotal) * 100;

  if (netProfitPct >= 0.25) {
    console.log(`    ✅ ¡PROFIT ENCONTRADO! Ganancia Neta: ${netProfitPct.toFixed(3)}% (${netProfitUsdt.toFixed(2)} USDT)`);
  } else {
    console.log(`    ❌ NO HAY PROFIT DEL 0.25%.`);
    console.log(`       Ganancia Actual: ${netProfitPct.toFixed(3)}% (${netProfitUsdt.toFixed(2)} USDT)`);
  }
  process.exit(0);
})();
