const { chromium } = require('playwright');
const MerchantFilterSkill = require('../src/skills/merchantFilter.js');

(async () => {
  console.log("🚀 Iniciando test aislado del filtro de comerciantes...");
  const browser = await chromium.launch({ headless: true });
  const context = await browser.newContext({
    userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36'
  });
  const page = await context.newPage();

  try {
    console.log("🌐 Navegando a Binance P2P (Banesco)...");
    await page.goto('https://p2p.binance.com/en/trade/Banesco/USDT?fiat=VES', { waitUntil: 'domcontentloaded' });
    
    // Inject CSS to hide OneTrust Banner just like GodMode does
    await page.addInitScript(() => {
      const style = document.createElement('style');
      style.innerHTML = '#onetrust-consent-sdk, .ot-sdk-container { display: none !important; pointer-events: none !important; }';
      document.head.appendChild(style);
    });

    await page.waitForTimeout(6000); // Esperar carga de React

    console.log("🔍 Intentando apagar el filtro (wantVerified = false)...");
    const res1 = await MerchantFilterSkill.setVerified(page, false);
    console.log("➡️ Resultado 1:", res1);

    await page.waitForTimeout(3000);

    console.log("🔍 Intentando encender el filtro (wantVerified = true)...");
    const res2 = await MerchantFilterSkill.setVerified(page, true);
    console.log("➡️ Resultado 2:", res2);

  } catch (err) {
    console.error("❌ Error en el test:", err);
  } finally {
    await browser.close();
    console.log("✅ Test finalizado.");
  }
})();
