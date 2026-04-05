const { chromium } = require('playwright');

(async () => {
  try {
    // 1. Connect to the local Chrome CDP endpoint that Bash just opened
    const browser = await chromium.connectOverCDP('http://localhost:9222', { timeout: 15000 });
    
    // 2. Find or open the WhatsApp Web tab
    const contexts = browser.contexts();
    let waPage = null;
    
    for (const context of contexts) {
      for (const page of context.pages()) {
        const title = await page.title();
        if (title.includes('WhatsApp')) {
          waPage = page;
          break;
        }
      }
      if (waPage) break;
    }

    if (!waPage) {
      console.log("⚠️ No se encontró la pestaña de WhatsApp. Abriendo una nueva...");
      const context = contexts[0];
      waPage = await context.newPage();
      await waPage.goto('https://web.whatsapp.com', { waitUntil: 'domcontentloaded' });
    }

    console.log("⏳ Esperando que WhatsApp Web cargue y autentique (hasta 60 segundos)...");
    
    // 3. The ultimate proof that WhatsApp is loaded AND authenticated is the appearance of the Search Bar
    const searchInputSelector = 'input[type="text"][data-tab="3"], [data-tab="3"]';
    
    // We give it 60 seconds because WhatsApp Web can take a while to download messages and decrypt
    await waPage.waitForSelector(searchInputSelector, { state: 'attached', timeout: 60000 });
    
    console.log("✅ ¡WhatsApp Web está 100% cargado y listo para recibir ráfagas!");
    await browser.close();
    process.exit(0);

  } catch (error) {
    console.error(`❌ ERROR CRÍTICO: ${error.message}`);
    console.log("⚠️ Verifica si necesitas escanear el código QR en Chrome.");
    process.exit(1);
  }
})();