const { chromium } = require('playwright');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const CDP_URL = 'http://localhost:9223';
const CHAT_NAME = "Registros de ordenes y ciclos";
const OUTPUT_DIR = path.join(__dirname, 'data/receipts');
const HASH_FILE = path.join(__dirname, 'data/processed_hashes.json');

if (!fs.existsSync(OUTPUT_DIR)) fs.mkdirSync(OUTPUT_DIR, { recursive: true });

let processedHashes = new Set();
if (fs.existsSync(HASH_FILE)) {
    try { processedHashes = new Set(JSON.parse(fs.readFileSync(HASH_FILE, 'utf8'))); } catch(e){}
}

function getHash(base64Data) {
    return crypto.createHash('md5').update(base64Data).digest('hex');
}

(async () => {
    console.log("🚀 Starting Lightbox Ninja Extractor...");
    let browser;
    try {
        browser = await chromium.connectOverCDP(CDP_URL, { timeout: 15000 });
        const page = browser.contexts()[0].pages().find(p => p.url().includes('whatsapp')) || await browser.contexts()[0].newPage();
        
        if (!page.url().includes('whatsapp.com')) await page.goto('https://web.whatsapp.com');
        
        // 1. Enter Chat
        await page.waitForSelector('input[data-tab="3"]', { state: 'visible', timeout: 30000 });
        const searchInput = page.locator('input[data-tab="3"]').first();
        await searchInput.fill('');
        await searchInput.fill(CHAT_NAME);
        await page.waitForTimeout(2000);
        await page.locator(`span[title="${CHAT_NAME}"]`).first().click();
        await page.waitForTimeout(3000);

        // 2. Open Lightbox by clicking the LAST visible image in the chat
        console.log("Looking for an image to click...");
        const imgs = await page.$$('img[src^="blob:"]');
        if (imgs.length === 0) {
            console.log("No images found to click. Chat might be empty or not loaded.");
            process.exit(0);
        }
        
        // Click the last one
        await imgs[imgs.length - 1].click({ force: true });
        console.log("Clicked! Waiting for fullscreen gallery to open...");
        await page.waitForTimeout(3000);

        let totalDownloaded = 0;
        let duplicateCount = 0;
        let previousHash = null;
        let consecutiveSameImage = 0;

        // 3. Traverse backward through history using ArrowLeft
        for (let i = 1; i <= 200; i++) { // Max 200 images back
            console.log(`\n--- Gallery Image ${i} ---`);
            
            // Extract the active fullscreen image
            const b64Data = await page.evaluate(async () => {
                // In WA Web lightbox, the main image is usually the largest one
                const allImgs = Array.from(document.querySelectorAll('img[src^="blob:"]'));
                if (allImgs.length === 0) return null;
                
                // Find the image taking up the most screen space (the active HD one)
                let largestImg = allImgs[0];
                let maxArea = 0;
                for (const img of allImgs) {
                    const rect = img.getBoundingClientRect();
                    const area = rect.width * rect.height;
                    if (area > maxArea) {
                        maxArea = area;
                        largestImg = img;
                    }
                }
                
                if (maxArea < 100000) return null; // If it's smaller than ~300x300, it's a thumbnail, ignore

                try {
                    const response = await fetch(largestImg.src);
                    const blob = await response.blob();
                    return new Promise((resolve) => {
                        const reader = new FileReader();
                        reader.onloadend = () => resolve(reader.result.split(',')[1]);
                        reader.readAsDataURL(blob);
                    });
                } catch (e) {
                    return null;
                }
            });

            if (!b64Data) {
                console.log("Could not extract image data. WhatsApp might be loading or blocked.");
                // Try to go left anyway
                await page.keyboard.press('ArrowLeft');
                await page.waitForTimeout(2000);
                continue;
            }

            const currentHash = getHash(b64Data);
            
            // Safety check: if the image didn't change at all after pressing Left
            if (currentHash === previousHash) {
                consecutiveSameImage++;
                if (consecutiveSameImage >= 3) {
                    console.log("Reached the very first image in the chat history (End of gallery).");
                    break;
                }
            } else {
                consecutiveSameImage = 0;
            }
            previousHash = currentHash;

            // Check deduplication
            if (processedHashes.has(currentHash)) {
                duplicateCount++;
                console.log(`Image already in database. Skip count: ${duplicateCount}/5`);
                if (duplicateCount >= 5) {
                    console.log("Hit 5 already processed images in a row. Stopping backward traversal.");
                    break;
                }
            } else {
                duplicateCount = 0; // Reset
                const fileName = `Angel_Molina_${currentHash.substring(0, 6)}.png`;
                fs.writeFileSync(path.join(OUTPUT_DIR, fileName), Buffer.from(b64Data, 'base64'));
                processedHashes.add(currentHash);
                totalDownloaded++;
                console.log(`[NEW] Saved HD Gallery Image: ${fileName}`);
                
                // Save incrementally
                fs.writeFileSync(HASH_FILE, JSON.stringify(Array.from(processedHashes), null, 2));
            }

            // Press Left Arrow to go to older image
            console.log("Pressing ArrowLeft to load older image...");
            await page.keyboard.press('ArrowLeft');
            
            // Wait for WhatsApp to fetch and render the HD blob of the previous image
            await page.waitForTimeout(2500); 
        }

        // Press Escape to close gallery
        await page.keyboard.press('Escape');
        console.log(`\n🎉 Gallery Extraction Complete! Total NEW images downloaded: ${totalDownloaded}`);

    } catch (e) {
        console.error("Fatal Error:", e.message);
    } finally {
        if (browser) await browser.close();
    }
})();
