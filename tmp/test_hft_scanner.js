const pLimit = require('p-limit');
const BrowserSkill = require('../src/skills/browser');
const ScrapeSkill = require('../src/skills/scrape');
const NavigateSkill = require('../src/skills/navigate');
const ScanAgent = require('../src/agents/scanAgent');
const LiquiditySkill = require('../src/skills/liquidity');
const VelocitySkill = require('../src/skills/velocity');

(async () => {
  console.log("=== INICIANDO FASE 1 (ESCANEO PESADO) - Solo Banesco Normal ===");
  const limit = pLimit(4);
  const jobs = [
    limit(() => new ScanAgent({ url: 'https://p2p.binance.com/en/trade/Banesco/USDT?fiat=VES', payment_method: 'Banesco', side: 'BUY', trade_type: 'NORMAL', merchant_filter: 'ALL', ves_amount: null, max_pages: 999 }).execute()),
    limit(() => new ScanAgent({ url: 'https://p2p.binance.com/en/trade/sell/USDT?fiat=VES&payment=Banesco', payment_method: 'Banesco', side: 'SELL', trade_type: 'NORMAL', merchant_filter: 'ALL', ves_amount: null, max_pages: 999 }).execute())
  ];

  const results = await Promise.all(jobs);
  const buyRes = results.find(r => r.config.side === 'BUY');
  const sellRes = results.find(r => r.config.side === 'SELL');

  console.log(`✅ FASE 1 COMPLETADA.`);
  console.log(`LIQUIDEZ ABSOLUTA BANESCO -> OFERTA (BUY): ${buyRes.liquidity.total_usdt} USDT | DEMANDA (SELL): ${sellRes.liquidity.total_usdt} USDT`);

  console.log("\n=== INICIANDO FASE 2 (HFT TABS 5s) ===");
  const { browser } = await BrowserSkill.launch();
  const context = browser.contexts()[0];
  
  const pageBuy = await context.newPage();
  await NavigateSkill.goto(pageBuy, 'https://p2p.binance.com/en/trade/Banesco/USDT?fiat=VES');
  
  const pageSell = await context.newPage();
  await NavigateSkill.goto(pageSell, 'https://p2p.binance.com/en/trade/sell/USDT?fiat=VES&payment=Banesco');

  let oldBuyAds = buyRes.ads.slice(0, 10); // Approximation of page 1
  let oldSellAds = sellRes.ads.slice(0, 10); // Approximation of page 1

  console.log("⏳ Simulando 2 ciclos de 5 segundos...");

  for (let i = 1; i <= 2; i++) {
    await new Promise(r => setTimeout(r, 5000));
    console.log(`\n--- CICLO HFT #${i} ---`);

    // Reload pages
    await Promise.all([
      pageBuy.reload({ waitUntil: 'domcontentloaded', timeout: 15000 }).catch(() => {}),
      pageSell.reload({ waitUntil: 'domcontentloaded', timeout: 15000 }).catch(() => {})
    ]);

    const [{ ads: newBuyAds }, { ads: newSellAds }] = await Promise.all([
      ScrapeSkill.extractPage(pageBuy),
      ScrapeSkill.extractPage(pageSell)
    ]);

    const velBuy = VelocitySkill.calculateDelta(oldBuyAds, newBuyAds);
    const velSell = VelocitySkill.calculateDelta(oldSellAds, newSellAds);

    console.log(`Lado COMPRA (Oferta): Extraídos ${newBuyAds.length} anuncios de Página 1`);
    console.log(`  > Drenaje: ${velBuy.usdt_drained} USDT | Entradas: ${velBuy.usdt_added} USDT`);
    if (velBuy.top5_outflow.length > 0) console.log(`  > Top 1 Salida: ${velBuy.top5_outflow[0].name} (-${velBuy.top5_outflow[0].amount} USDT)`);

    console.log(`Lado VENTA (Demanda): Extraídos ${newSellAds.length} anuncios de Página 1`);
    console.log(`  > Drenaje: ${velSell.usdt_drained} USDT | Entradas: ${velSell.usdt_added} USDT`);
    if (velSell.top5_outflow.length > 0) console.log(`  > Top 1 Salida: ${velSell.top5_outflow[0].name} (-${velSell.top5_outflow[0].amount} USDT)`);

    oldBuyAds = newBuyAds;
    oldSellAds = newSellAds;
  }

  await BrowserSkill.close(browser);
  process.exit(0);
})();
