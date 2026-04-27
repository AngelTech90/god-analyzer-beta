const { chromium } = require('playwright');
const fs = require('fs');
const path = require('path');

const CDP_URL = 'http://localhost:9223';
const CHAT_NAME = "Registros de ordenes y ciclos";
const OUTPUT_DIR = path.join(__dirname, 'data/receipts');
const IDS_FILE = path.join(__dirname, 'data/processed_msg_ids.json');

if (!fs.existsSync(OUTPUT_DIR)) fs.mkdirSync(OUTPUT_DIR, { recursive: true });

let processedIds = new Set();
if (fs.existsSync(IDS_FILE)) {
    try { processedIds = new Set(JSON.parse(fs.readFileSync(IDS_FILE, 'utf8'))); } catch(e){}
}

(async () => {
    console.log("🚀 Starting Bulletproof Extractor...");
    let browser;
    try {
        browser = await chromium.connectOverCDP(CDP_URL, { timeout: 15000 });
        const page = browser.contexts()[0].pages().find(p => p.url().includes('whatsapp')) || await browser.contexts()[0].newPage();
        
        if (!page.url().includes('whatsapp.com')) {
            await page.goto('https://web.whatsapp.com');
        }
        
        await page.waitForSelector('input[data-tab="3"]', { state: 'visible', timeout: 30000 });
        const searchInput = page.locator('input[data-tab="3"]').first();
        await searchInput.fill('');
        await searchInput.fill(CHAT_NAME);
        await page.waitForTimeout(2000);
        await page.locator(`span[title="${CHAT_NAME}"]`).first().click();
        await page.waitForTimeout(3000);

        let unchangedCount = 0;
        let lastTopId = null;
        let totalDownloaded = 0;

        for (let loop = 1; loop <= 200; loop++) {
            console.log(`\n--- Scroll Cycle ${loop} ---`);
            
            // 1. Extract images using data-id
            const extracted = await page.evaluate(async () => {
                const results = [];
                const msgs = document.querySelectorAll('div[data-id]');
                
                for (const msg of msgs) {
                    const msgId = msg.getAttribute('data-id');
                    const img = msg.querySelector('img[src^="blob:"]');
                    if (img && msgId) {
                        try {
                            const res = await fetch(img.src);
                            const blob = await res.blob();
                            const b64 = await new Promise(resolve => {
                                const reader = new FileReader();
                                reader.onloadend = () => resolve(reader.result);
                                reader.readAsDataURL(blob);
                            });
                            results.push({ id: msgId, b64: b64.split(',')[1] });
                        } catch(e) {}
                    }
                }
                return results;
            });

            // 2. Save new images
            let newInLoop = 0;
            for (const item of extracted) {
                if (!processedIds.has(item.id)) {
                    // Safe filename
                    const safeId = item.id.replace(/[^a-zA-Z0-9]/g, '_').substring(0, 30);
                    fs.writeFileSync(path.join(OUTPUT_DIR, `MSG_${safeId}.png`), Buffer.from(item.b64, 'base64'));
                    processedIds.add(item.id);
                    newInLoop++;
                    totalDownloaded++;
                    console.log(`[NEW] Saved image from msg: ${safeId}`);
                }
            }
            
            if (newInLoop > 0) {
                fs.writeFileSync(IDS_FILE, JSON.stringify(Array.from(processedIds), null, 2));
            }

            // 3. Scroll to the absolute oldest message in the DOM to force React to load history
            const currentTopId = await page.evaluate(() => {
                const msgs = document.querySelectorAll('div[data-id]');
                if (msgs.length > 0) {
                    msgs[0].scrollIntoView({ behavior: 'smooth', block: 'start' });
                    return msgs[0].getAttribute('data-id');
                }
                return null;
            });

            if (currentTopId === lastTopId) {
                unchangedCount++;
                console.log(`No new history loaded. Attempt ${unchangedCount}/5...`);
            } else {
                unchangedCount = 0;
            }
            
            lastTopId = currentTopId;

            if (unchangedCount >= 5) {
                console.log("✅ Reached the absolute top of the chat history.");
                break;
            }

            // Wait 3.5 seconds for WhatsApp to fetch older messages from server
            await page.waitForTimeout(3500);
        }
        
        console.log(`\n🎉 Extraction Complete! Total unique images downloaded: ${totalDownloaded}`);

    } catch (e) {
        console.error("Error:", e.message);
    } finally {
        if (browser) await browser.close();
    }
})();
