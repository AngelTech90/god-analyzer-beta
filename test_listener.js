const { chromium } = require('playwright');
(async () => {
    const browser = await chromium.connectOverCDP('http://localhost:9223', { timeout: 15000 });
    const page = browser.contexts()[0].pages().find(p => p.url().includes('whatsapp'));
    
    const msgs = await page.$$('div.message-in, div.message-out');
    console.log(`Encontrados ${msgs.length} mensajes en pantalla.`);
    
    for (let i = 0; i < msgs.length; i++) {
        const msg = msgs[i];
        const rawText = await msg.evaluate(n => n.innerText).catch(()=>'');
        if (rawText.includes('/cargarOperativas')) {
            console.log(`[EXITO] Mensaje #${i} contiene el comando:`, JSON.stringify(rawText));
        } else {
            if (i > msgs.length - 5) {
               console.log(`Mensaje #${i} (no es comando):`, JSON.stringify(rawText));
            }
        }
    }
    await browser.close();
})();
