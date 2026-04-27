const { chromium } = require('playwright');
(async () => {
    const browser = await chromium.connectOverCDP('http://localhost:9223', { timeout: 15000 });
    const page = browser.contexts()[0].pages().find(p => p.url().includes('whatsapp'));
    
    // Buscar el footer (la barra donde se escribe el mensaje)
    const icons = await page.evaluate(() => {
        const footer = document.querySelector('footer');
        if (!footer) return "No footer found";
        const spans = Array.from(footer.querySelectorAll('span[data-icon]'));
        return spans.map(s => s.getAttribute('data-icon'));
    });
    
    console.log("Íconos en la barra de chat:");
    console.log(icons);
    
    // Si encontramos el plus, le hacemos click y vemos si aparece el input
    if (icons.includes('plus')) {
        console.log("Clicking plus...");
        await page.click('span[data-icon="plus"]');
        await page.waitForTimeout(1000);
        
        const inputs = await page.evaluate(() => {
            return Array.from(document.querySelectorAll('input[type="file"]')).map(el => ({
                accept: el.getAttribute('accept')
            }));
        });
        console.log("Inputs después de clickear attach:", inputs);
        
        // Enviar archivo
        const docInput = inputs.find(i => i.accept === '*' || i.accept.includes('*/*') || i.accept.includes('application/'));
        if (docInput) {
            console.log("¡Input de documento apareció! Subiendo archivo...");
            // The selector might be accept="*" or similar
            const acceptVal = docInput.accept;
            await page.setInputFiles(\`input[type="file"][accept="\${acceptVal}"]\`, 'dummy_data.json');
            await page.waitForTimeout(3000);
            await page.click('span[data-icon="send"]');
            console.log("Archivo enviado.");
        }
        await page.keyboard.press('Escape');
    }
    
    await browser.close();
})();
