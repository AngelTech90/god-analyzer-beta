const { chromium } = require('playwright');
(async () => {
    const browser = await chromium.connectOverCDP('http://localhost:9223', { timeout: 15000 });
    const page = browser.contexts()[0].pages().find(p => p.url().includes('whatsapp'));
    
    // Buscar todos los inputs de tipo file en el DOM actual
    const inputs = await page.evaluate(() => {
        return Array.from(document.querySelectorAll('input[type="file"]')).map(el => ({
            accept: el.getAttribute('accept'),
            multiple: el.getAttribute('multiple')
        }));
    });
    
    console.log("Inputs de archivo disponibles en WhatsApp Web:");
    console.log(inputs);
    await browser.close();
})();
