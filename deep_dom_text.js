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

        const msgsHTML = await page.evaluate(() => {
            const nodes = document.querySelectorAll('div.message-in, div.message-out');
            if (nodes.length === 0) return "No messages";
            
            // Get the LAST text message in the DOM to see its inner HTML
            let lastTextNode = nodes[nodes.length - 1];
            // Walk backwards if the last one is an image
            for(let i = nodes.length - 1; i >= 0; i--) {
                 if(nodes[i].innerText.includes('cargarOperativas') || nodes[i].innerText.length > 5) {
                      lastTextNode = nodes[i];
                      break;
                 }
            }
            
            // Just return the raw innerText of the whole block and the innerHTML
            return {
                rawText: lastTextNode.innerText,
                className: lastTextNode.className
            };
        });

        console.log("DOM crudo del último mensaje de texto:");
        console.log(msgsHTML);

        await browser.close();
    } catch(e) {
        console.error(e.message);
    }
})();
