const BrowserSkill = require('../src/skills/browser');
const ScrapeSkill = require('../src/skills/scrape');
const NavigateSkill = require('../src/skills/navigate');
const MerchantFilterSkill = require('../src/skills/merchantFilter');

(async () => {
  console.log("=== INICIANDO DIAGNÓSTICO PROFUNDO ===");
  const { browser, page } = await BrowserSkill.launchHeadless();

  try {
    console.log("1. Navegando a Banesco BUY...");
    await NavigateSkill.goto(page, 'https://p2p.binance.com/en/trade/Banesco/USDT?fiat=VES');
    
    // Inject CSS to hide cookie banner
    await page.addStyleTag({ content: '#onetrust-consent-sdk { display: none !important; pointer-events: none !important; }' });

    console.log("2. Comprobando tabla ANTES de tocar filtros...");
    let { ads } = await ScrapeSkill.extractPage(page);
    console.log(`-> Anuncios visibles: ${ads.length}`);

    console.log("3. Intentando apagar 'Verificados'...");
    const filterRes = await MerchantFilterSkill.setVerified(page, false);
    console.log(`-> Resultado del filtro:`, filterRes);

    console.log("4. Comprobando tabla DESPUÉS de tocar filtros...");
    let resAfter = await ScrapeSkill.extractPage(page);
    console.log(`-> Anuncios visibles: ${resAfter.ads.length}`);
    
    if (resAfter.ads.length === 0) {
      console.log("⚠️ LA TABLA ESTÁ VACÍA O INVISIBLE. Volcando DOM para investigar...");
      const html = await page.content();
      const fs = require('fs');
      fs.writeFileSync('tmp/diagnostic_dump.html', html);
      console.log("-> DOM guardado en tmp/diagnostic_dump.html");
    }

  } catch (err) {
    console.error("Error global:", err);
  } finally {
    await BrowserSkill.close(browser);
  }
})();
