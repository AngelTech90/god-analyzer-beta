const { chromium } = require('playwright');

(async () => {
  try {
    console.log("Conectando al Chrome local vía CDP...");
    const browser = await chromium.connectOverCDP('http://localhost:9222');
    
    let waPage = null;
    for (const context of browser.contexts()) {
      for (const page of context.pages()) {
        if ((await page.title()).includes('WhatsApp')) {
          waPage = page; break;
        }
      }
      if (waPage) break;
    }

    if (!waPage) {
      console.log("❌ Pestaña de WhatsApp no encontrada.");
      process.exit(1);
    }

    console.log("✅ Pestaña detectada. Intentando inyectar en el modal que tenés en pantalla...");

    // En base al HTML que pegaste, el input tiene data-tab="10"
    const messageInputSelector = 'div[contenteditable="true"][data-tab="10"]';
    
    // Restauramos visibilidad por si el DOM Cleaner lo tenía oculto (aunque el input no suele estarlo)
    await waPage.waitForSelector(messageInputSelector, { state: 'visible', timeout: 5000 });
    
    const messageInput = waPage.locator(messageInputSelector);

    // Escribir el mensaje en el chat activo y enviar
    const msg = `🤖 *SISTEMA CENTRAL*: Análisis de tu HTML completado. El selector \`data-tab="10"\` funciona a la perfección en este grupo.`;
    
    await messageInput.fill(msg);
    await waPage.keyboard.press('Enter');

    console.log(`✅ ¡Mensaje inyectado y enviado al chat abierto!`);
    await browser.close();
  } catch (err) {
    console.error("Error conectando a CDP:", err.message);
  }
})();
