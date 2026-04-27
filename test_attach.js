const { chromium } = require('playwright');
const path = require('path');
(async () => {
    try {
        const browser = await chromium.connectOverCDP('http://localhost:9223', { timeout: 15000 });
        const page = browser.contexts()[0].pages().find(p => p.url().includes('whatsapp'));
        
        console.log("Buscando el botón de adjuntar...");
        const attachBtn = await page.$('span[data-icon="plus"]');
        if (attachBtn) {
            console.log("Botón PLUS encontrado. Click...");
            await attachBtn.click();
            await page.waitForTimeout(1000);
            
            // Buscar la opción de Documento
            const docBtn = await page.$('path[d="M19.141 3.521a.75.75 0 0 1 .53.22l4.588 4.588a.75.75 0 0 1 .22.53v10.516a2.25 2.25 0 0 1-2.25 2.25h-15a2.25 2.25 0 0 1-2.25-2.25v-15a2.25 2.25 0 0 1 2.25-2.25h9.912ZM18 5.31l-3.311-3.31h-7.61a.75.75 0 0 0-.75.75v15a.75.75 0 0 0 .75.75h15a.75.75 0 0 0 .75-.75V7.188h-4.078a.75.75 0 0 1-.75-.75V5.31Zm1.5 1.5-1.5-1.5v1.5h1.5Z"]');
            
            if (docBtn) console.log("¡Icono de Documento encontrado por SVG path!");
            
            // Wait, we can just intercept the filechooser on the whole page, and click the input directly to see if it works when visible
            const [fileChooser] = await Promise.all([
                page.waitForEvent('filechooser', { timeout: 5000 }),
                page.evaluate(() => {
                    const inputs = Array.from(document.querySelectorAll('input[type="file"]'));
                    inputs.find(i => i.accept === '*').click();
                })
            ]);
            console.log("Filechooser event disparado exitosamente con click al input.");
            await fileChooser.setFiles(path.join(__dirname, 'dummy_data.json'));
            
            await page.waitForTimeout(3000);
            const sendBtn = await page.$('span[data-icon="send"]');
            if (sendBtn) console.log("¡Botón SEND detectado!");
            await page.keyboard.press('Escape');
        } else {
            console.log("No encontré el PLUS.");
            // Print all icons
            const icons = await page.evaluate(() => Array.from(document.querySelectorAll('span[data-icon]')).map(s => s.getAttribute('data-icon')));
            console.log(icons.filter(i => i.includes('clip') || i.includes('plus') || i.includes('attach')));
        }
        
        await browser.close();
    } catch(e) {
        console.error("Error:", e.message);
    }
})();
