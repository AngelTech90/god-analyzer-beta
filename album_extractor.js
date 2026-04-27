const { chromium } = require('playwright');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const CDP_URL = 'http://localhost:9223';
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
    console.log("🚀 Starting Gallery 'Siguiente' Extractor...");
    let browser;
    try {
        browser = await chromium.connectOverCDP(CDP_URL, { timeout: 15000 });
        const page = browser.contexts()[0].pages().find(p => p.url().includes('whatsapp')) || await browser.contexts()[0].newPage();

        // Find the very first image in the chat (topmost visible)
        const imgs = await page.$$('img[src^="blob:"]');
        if (imgs.length === 0) {
            console.log("No images visible in the chat DOM. Scroll manually to them!");
            process.exit(0);
        }

        console.log(`Found ${imgs.length} visible thumbnails in DOM. Clicking the FIRST one to open Gallery...`);
        await imgs[0].click({ force: true });
        
        // Wait for the lightbox to open
        await page.waitForTimeout(2500);

        let totalDownloaded = 0;
        const nextButtonSelector = 'button[aria-label="Siguiente"]';

        for (let i = 1; i <= 200; i++) {
            console.log(`\n--- Reading Gallery Image ${i} ---`);
            
            // Wait for the high-res image to be fully rendered
            await page.waitForTimeout(1500);

            // Extract active image
            const b64Data = await page.evaluate(async () => {
                const allImgs = Array.from(document.querySelectorAll('img[src^="blob:"]'));
                if (allImgs.length === 0) return null;
                
                // Find the image taking up the most screen space (the active HD one in the lightbox)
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
                
                if (maxArea < 50000) return null; // Ignore tiny thumbnails in the bottom strip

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

            if (b64Data) {
                const currentHash = getHash(b64Data);
                if (!processedHashes.has(currentHash)) {
                    const fileName = `Angel_Molina_${currentHash.substring(0, 8)}.png`;
                    fs.writeFileSync(path.join(OUTPUT_DIR, fileName), Buffer.from(b64Data, 'base64'));
                    processedHashes.add(currentHash);
                    fs.writeFileSync(HASH_FILE, JSON.stringify(Array.from(processedHashes), null, 2));
                    totalDownloaded++;
                    console.log(`[NEW] Saved: ${fileName}`);
                } else {
                    console.log("Image already in DB. Skipping.");
                }
            } else {
                console.log("Could not extract image data. Wait or blocked.");
            }

            // Click "Siguiente" based on the user's exact selector
            const nextBtn = await page.$(nextButtonSelector);
            if (!nextBtn) {
                console.log("No 'Siguiente' button found. Reached end of gallery.");
                break;
            }

            // Check if disabled (end of album)
            const isDisabled = await nextBtn.getAttribute('aria-disabled');
            if (isDisabled === "true") {
                console.log("'Siguiente' button is disabled. Reached end of album/gallery.");
                break;
            }

            console.log("Clicking 'Siguiente'...");
            await nextBtn.click({ force: true });
        }

        await page.keyboard.press('Escape');
        console.log(`\n🎉 Gallery Extraction Complete! Total new images: ${totalDownloaded}`);

    } catch (e) {
        console.error("Error:", e.message);
    } finally {
        if (browser) await browser.close();
    }
})();
