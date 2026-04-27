const { chromium } = require('playwright');
(async () => {
    try {
        const browser = await chromium.connectOverCDP('http://localhost:9223', { timeout: 15000 });
        const contexts = browser.contexts();
        const page = contexts[0].pages().find(p => p.url().includes('whatsapp'));
        
        if (!page) {
            console.log("No WhatsApp tab found.");
            process.exit(1);
        }

        const msgs = await page.evaluate(() => {
            const nodes = document.querySelectorAll('div.message-in, div.message-out');
            const res = [];
            // Get last 5 messages to see what's there
            const start = Math.max(0, nodes.length - 5);
            for(let i = start; i < nodes.length; i++) {
                const msg = nodes[i];
                let text = msg.querySelector('div.selectable-text span')?.innerText || '';
                if (!text) {
                    text = msg.querySelector('.copyable-text')?.innerText || '';
                }
                res.push(text);
            }
            return res;
        });

        console.log("Últimos 5 mensajes leídos tal cual los ve el DOM:");
        msgs.forEach((m, idx) => console.log(`[${idx}]: "${m.trim()}"`));

        await browser.close();
    } catch(e) {
        console.error(e.message);
    }
})();
