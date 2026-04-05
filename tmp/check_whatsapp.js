const { chromium } = require('playwright');

(async () => {
  try {
    console.log("Conectando al navegador local por CDP (Puerto 9222)...");
    const browser = await chromium.connectOverCDP('http://localhost:9222');
    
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
      console.log("❌ No encontré ninguna pestaña con WhatsApp abierto.");
      process.exit(1);
    }

    console.log("✅ Pestaña de WhatsApp detectada.");

    const chatName = await waPage.evaluate(() => {
      const mainHeader = document.querySelector('#main header');
      if (!mainHeader) return "Ningún chat abierto";
      
      const titleSpan = mainHeader.querySelector('span[dir="auto"][title], span[title], span[dir="ltr"][title]');
      return titleSpan ? (titleSpan.getAttribute('title') || titleSpan.innerText) : "Nombre oculto/desconocido";
    });

    console.log(`\n💬 CHAT ACTUALMENTE ABIERTO: "${chatName}"\n`);
    
    // Test: Clear the DOM to make it a bot terminal
    await waPage.evaluate(() => {
      // Hide everything on the left side
      const style = document.createElement('style');
      style.innerHTML = `
        #side { display: none !important; }
        header { background-color: #111 !important; border: none !important; }
        .app-wrapper-web .two > div:first-child { flex: 0 0 0px !important; }
        [data-asset-intro-image-light] { display: none !important; }
        div[style*="background-image"] { background-image: none !important; background-color: #000 !important; }
      `;
      document.head.appendChild(style);
    });

    console.log("🧹 DOM de WhatsApp despejado exitosamente.");
    
    await browser.close(); // Only closes our CDP connection, leaves Chrome running
  } catch (err) {
    console.error("Error conectando a CDP:", err.message);
  }
})();
