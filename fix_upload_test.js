const { chromium } = require('playwright');
const path = require('path');
(async () => {
    try {
        const browser = await chromium.connectOverCDP('http://localhost:9223', { timeout: 15000 });
        const page = browser.contexts()[0].pages().find(p => p.url().includes('whatsapp'));
        
        console.log("1. Abriendo el menú de adjuntos con 'plus-rounded'...");
        await page.click('span[data-icon="plus-rounded"]');
        await page.waitForTimeout(1000);
        
        console.log("2. Extrayendo los inputs escondidos de la página...");
        const inputs = await page.evaluate(() => {
            return Array.from(document.querySelectorAll('input[type="file"]')).map(el => ({
                accept: el.getAttribute('accept')
            }));
        });
        console.log("Inputs actuales:", inputs);
        
        const docInput = inputs.find(i => i.accept === '*' || i.accept.includes('*/*') || i.accept.includes('application/'));
        if (docInput) {
            console.log("✅ ¡Input de Documento en el DOM! El accept es: " + docInput.accept);
            
            const selector = 'input[type="file"][accept="' + docInput.accept + '"]';
            await page.setInputFiles(selector, path.join(__dirname, 'dummy_data.json'));
            console.log("Archivo inyectado en el DOM. Esperando previsualización (3s)...");
            
            await page.waitForTimeout(3000);
            
            const hasSend = await page.evaluate(() => !!document.querySelector('span[data-icon="send"]'));
            if (hasSend) {
                console.log("✅ Botón de ENVIAR (send) dibujado. Haciendo click...");
                await page.click('span[data-icon="send"]');
                await page.waitForTimeout(2000);
                console.log("¡Archivo enviado al chat!");
            } else {
                console.log("❌ No apareció la previsualización del documento. Íconos en pantalla:");
                const icons = await page.evaluate(() => Array.from(document.querySelectorAll('span[data-icon]')).map(s => s.getAttribute('data-icon')));
                console.log(icons.filter(i => i.includes('send') || i.includes('document')));
            }
        } else {
            console.log("❌ No se generó el input para documentos después de clickear el Plus.");
        }
        
        await page.keyboard.press('Escape');
        await browser.close();
    } catch(e) {
        console.error("Error:", e.message);
    }
})();
