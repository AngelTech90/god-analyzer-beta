const { chromium } = require('playwright');

(async () => {
  try {
    const browser = await chromium.connectOverCDP('http://localhost:9224', { timeout: 15000 });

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
      console.log("⚠️ No se encontró pestaña de WhatsApp. Abriendo una nueva...");
      const context = contexts[0];
      waPage = await context.newPage();
      await waPage.goto('https://web.whatsapp.com', { waitUntil: 'domcontentloaded' });
    }

    console.log("⏳ Esperando que WhatsApp Web cargue y autentique (hasta 60 segundos)...");

    // Esperar el contenedor lateral de chats o el input de búsqueda como indicador de que logueó
    const searchInputSelector = '#pane-side, div[contenteditable="true"][data-tab="3"], input[data-tab="3"]';
    await waPage.waitForSelector(searchInputSelector, { state: 'attached', timeout: 60000 });

    console.log("✅ WhatsApp Web (Contabilidad) está cargado y autenticado.");
    await browser.close();
    process.exit(0);

  } catch (error) {
    console.error(`❌ ERROR: ${error.message}`);
    console.log("⚠️ Abre Chrome en http://localhost:9224 y escanea el código QR.");
    process.exit(1);
  }
})();
