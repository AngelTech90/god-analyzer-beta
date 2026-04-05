const BrowserSkill = require('../src/skills/browser');
const NavigateSkill = require('../src/skills/navigate');
const ScrapeSkill = require('../src/skills/scrape');
const FilterSkill = require('../src/skills/filter');
const ConversionSkill = require('../src/skills/conversion');
const FeeSkill = require('../src/skills/fee');
const LiquiditySkill = require('../src/skills/liquidity');

(async () => {
  console.log("=== INICIANDO TEST UNITARIO DE PIEZAS (HEADLESS) ===\n");
  const { browser, page } = await BrowserSkill.launchHeadless();

  await page.addInitScript(() => {
    const style = document.createElement('style');
    style.innerHTML = '#onetrust-consent-sdk, .ot-sdk-container { display: none !important; pointer-events: none !important; }';
    document.head.appendChild(style);
  });

  try {
    // --- TEST 1: Liquidez Total (Sin Filtros) ---
    console.log("▶️ TEST 1: Escaneo de Liquidez Total (Ej. Banesco BUY sin filtros)");
    await NavigateSkill.goto(page, 'https://p2p.binance.com/en/trade/Banesco/USDT?fiat=VES');
    let { ads: totalAds } = await ScrapeSkill.extractPage(page);
    
    let buyLiq = 0;
    let bestBuyPrice = 650; 
    
    if (totalAds.length > 0) {
      buyLiq = LiquiditySkill.compute(totalAds).total_usdt;
      bestBuyPrice = Math.min(...totalAds.map(a => a.price_ves).filter(p => p > 0));
      console.log(`   ✅ Extraídos ${totalAds.length} anuncios. Liquidez de la página: ${buyLiq} USDT.`);
      console.log(`   👇 Mostrando primeros 2 anuncios:`);
      totalAds.slice(0, 2).forEach(ad => console.log(`      - ${ad.merchant_name} | Precio: ${ad.price_ves} | Disp: ${ad.available_usdt} USDT`));
    }

    // --- TEST 2: Búsqueda de Brechas (Con Filtros de Capital) ---
    console.log("\n▶️ TEST 2: Búsqueda de Brechas (Ej. Banesco SELL con filtro de 1000 USDT)");
    const capitalUsdt = 1000;
    const rawVes = ConversionSkill.convertUsdtToVes(capitalUsdt, bestBuyPrice);
    const snappedVes = ConversionSkill.snapToGrid50k(rawVes);
    const sellLimitVes = ConversionSkill.calculateStandardLimit(snappedVes, bestBuyPrice, 20); // 20 pagos

    console.log(`   ⚙️ Matemática: ${capitalUsdt} USDT -> ${rawVes.toFixed(2)} VES -> Grid: ${snappedVes} VES`);
    console.log(`   ⚙️ Filtro Venta (Cap/20 pagos): ${sellLimitVes} VES`);

    await NavigateSkill.goto(page, 'https://p2p.binance.com/en/trade/sell/USDT?fiat=VES&payment=Banesco');
    await FilterSkill.setAmount(page, sellLimitVes);
    
    let { ads: gapAds } = await ScrapeSkill.extractPage(page);
    if (gapAds.length > 0) {
      console.log(`   ✅ Extraídos ${gapAds.length} anuncios filtrados.`);
      console.log(`   👇 Mostrando primeros 2 anuncios:`);
      gapAds.slice(0, 2).forEach(ad => console.log(`      - ${ad.merchant_name} | Precio: ${ad.price_ves} | Disp: ${ad.available_usdt} USDT`));
      
      const bestSellPrice = Math.max(...gapAds.map(a => a.price_ves).filter(p => p > 0));
      const profit = FeeSkill.standardProfit(bestBuyPrice, bestSellPrice, capitalUsdt);
      console.log(`   💰 Simulación Profit: Compra a ${bestBuyPrice}, Venta a ${bestSellPrice} -> Profit Neto: ${profit.net_profit_pct}%`);
    }

    // --- TEST 3: Venta Directa en Bloques (Sin Filtros) ---
    console.log("\n▶️ TEST 3: Cacería de Venta Directa (Ej. Bloques BDV/all-payments SELL)");
    await NavigateSkill.goto(page, 'https://p2p.binance.com/en/blockTrade/sell?fiat=VES&payment=all-payments&asset=USDT');
    
    let { ads: blockAds } = await ScrapeSkill.extractPage(page);
    if (blockAds.length > 0) {
      console.log(`   ✅ Extraídos ${blockAds.length} anuncios de bloques.`);
      console.log(`   👇 Mostrando primeros 2 anuncios:`);
      blockAds.slice(0, 2).forEach(ad => console.log(`      - ${ad.merchant_name} | Precio: ${ad.price_ves} | Min Limit: ${ad.min_limit_ves} VES`));
      
      const highestBidAd = blockAds.reduce((p, c) => (p.price_ves > c.price_ves) ? p : c);
      const rawTargetUsdt = highestBidAd.min_limit_ves / highestBidAd.price_ves;
      const normalizedTargetUsdt = ConversionSkill.normalizeUsdtLimit(rawTargetUsdt);
      const targetUsdtToTrade = normalizedTargetUsdt >= 20 ? normalizedTargetUsdt : rawTargetUsdt;

      console.log(`   ⚙️ Matemática Bloque: Límite Min ${highestBidAd.min_limit_ves} VES -> ${rawTargetUsdt.toFixed(2)} USDT -> Redondeado a la baja: ${normalizedTargetUsdt} USDT`);
      
      const directProfit = FeeSkill.volatileProfit(bestBuyPrice - 0.01, highestBidAd.price_ves, targetUsdtToTrade);
      console.log(`   💰 Simulación Direct Sell a ${highestBidAd.merchant_name} -> Profit Esperado: ${directProfit.net_profit_pct}%`);
      if (highestBidAd.advertiser_no) {
         console.log(`   🔗 Link Pakistán extraído: https://c2c.binance.com/en/advertiserDetail?advertiserNo=${highestBidAd.advertiser_no}`);
      }
    } else {
      console.log("   ⚠️ No hay bloques disponibles en este momento para all-payments.");
    }

  } catch (err) {
    console.error("❌ Error en el test:", err.message);
  } finally {
    await BrowserSkill.close(browser);
    console.log("\n=== TEST FINALIZADO ===");
  }
})();
