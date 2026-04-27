const { chromium } = require('playwright');
const fs = require('fs');
const fsPromises = require('fs/promises');
const crypto = require('crypto');
const path = require('path');

const CDP_URL = 'http://localhost:9223';
const CHAT_NAME = "Registros de ordenes y ciclos";
const BASE_DIR = '/home/angelmolina/Desktop/Software_development/Personal_business_projects/God_analyzer_beta';
const OUTPUT_DIR = path.join(BASE_DIR, 'data/receipts');
const HASH_FILE = path.join(BASE_DIR, 'data/processed_hashes.json');

async function ensureDirectories() {
    if (!fs.existsSync(OUTPUT_DIR)) {
        await fsPromises.mkdir(OUTPUT_DIR, { recursive: true });
    }
}

async function loadHashes() {
    if (fs.existsSync(HASH_FILE)) {
        const data = await fsPromises.readFile(HASH_FILE, 'utf8');
        try {
            return new Set(JSON.parse(data));
        } catch (e) {
            return new Set();
        }
    }
    return new Set();
}

async function saveHashes(hashesSet) {
    await fsPromises.writeFile(HASH_FILE, JSON.stringify(Array.from(hashesSet), null, 2));
}

function getHash(data) {
    return crypto.createHash('md5').update(data).digest('hex'); // MD5 para que matchee con el bot principal
}

(async () => {
    console.log("Starting WhatsApp Mass Downloader...");
    await ensureDirectories();
    const processedHashes = await loadHashes();
    console.log(`Loaded ${processedHashes.size} existing hashes.`);

    let browser;
    try {
        console.log(`Connecting to CDP at ${CDP_URL}...`);
        browser = await chromium.connectOverCDP(CDP_URL, { timeout: 15000 });
        const contexts = browser.contexts();
        const page = contexts[0].pages().find(p => p.url().includes('whatsapp')) || await contexts[0].newPage();

        console.log(`Using page: ${page.url()}`);
        if (!page.url().includes('whatsapp.com')) {
            console.log("Navigating to WhatsApp Web...");
            await page.goto('https://web.whatsapp.com');
        }

        console.log("Waiting for WhatsApp search bar...");
        const searchSelector = 'input[data-tab="3"]';
        await page.waitForSelector(searchSelector, { state: 'visible', timeout: 30000 });

        console.log(`Searching for chat: "${CHAT_NAME}"...`);
        const searchInput = page.locator(searchSelector).first();
        await searchInput.fill('');
        await searchInput.fill(CHAT_NAME);
        await page.waitForTimeout(2000);

        const chatTitle = page.locator(`span[title="${CHAT_NAME}"]`).first();
        await chatTitle.click();
        
        console.log("Chat opened. Starting extraction loop...");
        await page.waitForTimeout(3000);

        // Hover center screen to ensure scroll goes to the chat container
        await page.mouse.move(600, 400);

        let noNewHashesCount = 0;
        let totalDownloaded = 0;
        const maxLoops = 150; // Hasta 150 scrolls si hace falta

        for (let loop = 0; loop < maxLoops; loop++) {
            console.log(`\n--- Loop ${loop + 1}/${maxLoops} ---`);

            const images = await page.evaluate(async () => {
                const getBase64 = async (blobUrl) => {
                    try {
                        const response = await fetch(blobUrl);
                        const blob = await response.blob();
                        return new Promise((resolve) => {
                            const reader = new FileReader();
                            reader.onloadend = () => resolve(reader.result);
                            reader.readAsDataURL(blob);
                        });
                    } catch (e) {
                        return null; // Si expiró el blob, devuelve null
                    }
                };

                const msgs = document.querySelectorAll('div.message-in, div.message-out');
                const results = [];
                for (const msg of msgs) {
                    const img = msg.querySelector('img[src^="blob:"]');
                    if (img) {
                        const b64 = await getBase64(img.src);
                        if (b64) results.push(b64);
                    }
                }
                return results;
            });

            console.log(`Found ${images.length} valid blob(s) in current Virtual DOM.`);

            let newImagesInLoop = 0;

            for (const b64 of images) {
                const base64Data = b64.split(',')[1];
                const hash = getHash(base64Data);
                if (!processedHashes.has(hash)) {
                    const buffer = Buffer.from(base64Data, 'base64');
                    const fileName = `Angel_Molina_${hash.substring(0, 6)}.png`;
                    const filePath = path.join(OUTPUT_DIR, fileName);
                    
                    await fsPromises.writeFile(filePath, buffer);
                    processedHashes.add(hash);
                    newImagesInLoop++;
                    totalDownloaded++;
                    console.log(`[NEW] Saved: ${fileName}`);
                }
            }

            if (newImagesInLoop > 0) {
                await saveHashes(processedHashes);
                noNewHashesCount = 0;
                console.log(`Saved ${newImagesInLoop} new images. Hash database size: ${processedHashes.size}`);
            } else {
                noNewHashesCount++;
                console.log(`No new images found. Incrementing counter: ${noNewHashesCount}/8`);
            }

            if (noNewHashesCount >= 8) {
                console.log("\nReached top of chat or no new images for 8 scrolls. Breaking loop.");
                break;
            }

            console.log("Scrolling up gently...");
            await page.mouse.wheel(0, -3500); 
            await page.waitForTimeout(3000); // Darle 3 segundos exactos a WhatsApp para renderizar
        }

        console.log(`\n--- Done. Total NEW images downloaded this session: ${totalDownloaded} ---`);

    } catch (err) {
        console.error("Fatal Error:", err);
    } finally {
        if (browser) {
            await browser.close();
            console.log("Disconnected from CDP.");
        }
    }
})();
