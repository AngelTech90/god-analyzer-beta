const BrowserSkill = require('../src/skills/browser');
const ScrapeSkill = require('../src/skills/scrape');
const NavigateSkill = require('../src/skills/navigate');

(async () => {
  const { browser, page } = await BrowserSkill.launch();
  try {
    await NavigateSkill.goto(page, 'https://p2p.binance.com/en/trade/sell/USDT?fiat=VES&payment=Banesco');
    
    // Explicit wait just to be sure
    await page.waitForTimeout(5000);
    
    const { ads } = await ScrapeSkill.extractPage(page);
    console.log(`Anuncios extraídos: ${ads.length}`);

    if (ads && ads.length > 5) {
      const midMerchant = ads[5];
      console.log(`\n=== COMERCIANTE DE MEDIA TABLA (Posición #6) ===`);
      console.log(`Nombre: ${midMerchant.merchant_name}`);
      console.log(`Precio: ${midMerchant.price_ves} VES`);
      console.log(`Liquidez: ${midMerchant.available_usdt} USDT`);
      
      if (midMerchant.advertiser_no) {
        console.log(`\nLink Directo al Perfil: https://c2c.binance.com/en/advertiserDetail?advertiserNo=${midMerchant.advertiser_no}`);
      } else {
        console.log("\n❌ No se pudo extraer el advertiserNo de este comerciante.");
      }
    }
  } catch (err) {
    console.error(err);
  } finally {
    await BrowserSkill.close(browser);
  }
})();
