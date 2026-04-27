const { chromium } = require('playwright');
const path = require('path');
(async () => {
    try {
        const browser = await chromium.connectOverCDP('http://localhost:9223', { timeout: 15000 });
        const page = browser.contexts()[0].pages().find(p => p.url().includes('whatsapp'));
        
        console.log("1. Buscando botón Plus Rounded...");
        await page.locator('span[data-icon="plus-rounded"]').first().click();
        await page.waitForTimeout(1000);
        
        console.log("2. Esperando que el menú de adjuntos se abra...");
        // El input de documentos debería volverse activo/clickeable.
        // WhatsApp intercepta el input tipo archivo. Le pasamos el archivo directamente.
        const fileInput = await page.locator('input[accept="*"][type="file"]').first();
        await fileInput.setInputFiles(path.join(__dirname, 'dummy_data.json'));
        
        console.log("3. Esperando que cargue la previsualización del documento...");
        await page.waitForTimeout(3000);
        
        const sendBtn = await page.locator('span[data-icon="send"]').first();
        if (await sendBtn.isVisible()) {
            console.log("✅ ¡Botón SEND (Enviar) detectado exitosamente!");
            await sendBtn.click();
            console.log("Documento de prueba enviado. Todo el flujo UI validado.");
        } else {
            console.log("❌ Botón SEND no visible en la previsualización.");
        }
        
        await browser.close();
    } catch(e) {
        console.error("Error:", e.message);
    }
})();
