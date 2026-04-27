const { chromium } = require('playwright');
const path = require('path');
(async () => {
    try {
        const browser = await chromium.connectOverCDP('http://localhost:9223', { timeout: 15000 });
        const page = browser.contexts()[0].pages().find(p => p.url().includes('whatsapp'));
        
        console.log("Setting input files...");
        const inputSelector = 'input[accept="*"][type="file"]';
        // Subimos el dummy JSON para probar la interfaz
        await page.setInputFiles(inputSelector, path.join(__dirname, 'dummy_data.json'));
        
        console.log("Esperando 3 segundos a que cargue la vista previa de WhatsApp...");
        await page.waitForTimeout(3000);
        
        console.log("Buscando el botón de enviar en el DOM de la vista previa...");
        const buttons = await page.evaluate(() => {
            const spans = Array.from(document.querySelectorAll('span[data-icon]'));
            return spans.map(s => s.getAttribute('data-icon'));
        });
        
        console.log("Íconos disponibles en pantalla:");
        console.log(buttons.filter(i => i.includes('send') || i.includes('send-')));
        
        // Hacer click si lo encontramos
        const sendBtn = await page.$('span[data-icon="send"]');
        if (sendBtn) {
            console.log("¡Botón 'send' encontrado! Click.");
            await sendBtn.click();
            await page.waitForTimeout(3000);
        } else {
            console.log("¡Botón 'send' NO ENCONTRADO! Fallo la UI de previsualización.");
            // Print all buttons to see what changed
            console.log("Todos los íconos:", buttons);
            
            // Abort upload with escape
            await page.keyboard.press('Escape');
        }
        
        await browser.close();
    } catch(e) {
        console.error("Error crítico:", e.message);
    }
})();
