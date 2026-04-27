const { chromium } = require('playwright');
(async () => {
    const browser = await chromium.connectOverCDP('http://localhost:9223', { timeout: 15000 });
    const page = browser.contexts()[0].pages().find(p => p.url().includes('whatsapp'));
    
    const msgs = await page.$$('div.message-in, div.message-out');
    console.log(`Analyzing last 5 messages:`);
    
    for (let i = Math.max(0, msgs.length - 5); i < msgs.length; i++) {
        const msg = msgs[i];
        const dataId = await msg.getAttribute('data-id');
        let text = await msg.evaluate(n => n.innerText);
        console.log(`Msg ${i} [${dataId}]: ${JSON.stringify(text)}`);
        if (text && text.includes('/cargarOperativas')) {
            console.log(`  -> Match found!`);
        }
    }
    
    await browser.close();
})();
