const { chromium } = require('playwright');
(async () => {
    const browser = await chromium.connectOverCDP('http://localhost:9223', { timeout: 15000 });
    const page = browser.contexts()[0].pages().find(p => p.url().includes('whatsapp'));
    
    if (!page) {
        console.log("WhatsApp page not found.");
        process.exit(1);
    }
    
    const msgs = await page.evaluate(() => {
        const nodes = document.querySelectorAll('div.message-in, div.message-out');
        const results = [];
        for(let i = Math.max(0, nodes.length - 10); i < nodes.length; i++) {
            const msg = nodes[i];
            const isOut = msg.classList.contains('message-out');
            let t1 = msg.querySelector('div.selectable-text span')?.innerText || '';
            let t2 = msg.querySelector('.copyable-text')?.innerText || '';
            results.push({
                direction: isOut ? 'Out' : 'In',
                text1: t1,
                text2: t2
            });
        }
        return results;
    });
    
    console.log("Last messages in chat:");
    console.log(JSON.stringify(msgs, null, 2));
    
    await browser.close();
})();
