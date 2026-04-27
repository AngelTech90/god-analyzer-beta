const { chromium } = require('playwright');
(async () => {
    const browser = await chromium.connectOverCDP('http://localhost:9223', { timeout: 15000 });
    const page = browser.contexts()[0].pages().find(p => p.url().includes('whatsapp'));
    
    const inputs = await page.evaluate(() => {
        return Array.from(document.querySelectorAll('input[type="file"]')).map(el => ({
            accept: el.getAttribute('accept'),
            className: el.className
        }));
    });
    console.log(inputs);
    
    // Si hay uno que acepta *, inyectamos el archivo a la fuerza
    try {
        await page.setInputFiles('input[type="file"][accept="*"]', 'dummy_data.json');
        console.log("Archivo inyectado en el DOM!");
        await page.waitForTimeout(3000);
        const hasSendBtn = await page.evaluate(() => !!document.querySelector('span[data-icon="send"]'));
        console.log("¿Apareció el botón de enviar?", hasSendBtn);
        if (hasSendBtn) await page.click('span[data-icon="send"]');
    } catch(e) {
        console.log("Error inyectando:", e.message);
    }
    
    await browser.close();
})();
