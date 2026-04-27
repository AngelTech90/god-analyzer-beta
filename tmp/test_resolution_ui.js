const { chromium } = require('playwright');
const MerchantFilterSkill = require('../src/skills/merchantFilter.js');
const FilterSkill = require('../src/skills/filter.js');
const ScrapeSkill = require('../src/skills/scrape.js');

(async () => {
  console.log("🚀 Iniciando test aislado de resolución...");
  const browser = await chromium.launch({ headless: true });
  const context = await browser.newContext({
    userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
    viewport: { width: 1366, height: 768 }
  });
  const page = await context.newPage();

  try {
    console.log("🌐 Navegando a Binance (1366x768)...");
    await page.goto('https://p2p.binance.com/en/trade/Banesco/USDT?fiat=VES', { waitUntil: 'domcontentloaded' });
    
    await page.addInitScript(() => {
      const style = document.createElement('style');
      style.innerHTML = '#onetrust-consent-sdk, .ot-sdk-container { display: none !important; pointer-events: none !important; }';
      document.head.appendChild(style);
    });

    await page.waitForTimeout(6000); 

    console.log("🔍 Apagando filtro (Verificados)...");
    const res1 = await MerchantFilterSkill.setVerified(page, false);
    console.log("➡️ Resultado filtro verified:", res1);
    
    console.log("📈 Extrayendo página...");
    const res3 = await ScrapeSkill.extractPage(page);
    console.log(`➡️ Éxito: ${res3.success}, Anuncios extraídos: ${res3.ads.length}`);
    if (res3.ads.length > 0) {
      console.log("➡️ Primer anuncio detectado:", res3.ads[0].merchant_name, "-> Precio:", res3.ads[0].price_ves);
    }
  } catch (err) {
    console.error("❌ Error:", err);
  } finally {
    await browser.close();
    console.log("✅ Test de resolución finalizado.");
  }
})();
