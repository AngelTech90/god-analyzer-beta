const { chromium } = require('playwright');
const path = require('path');
const fs = require('fs');

(async () => {
    try {
        console.log("Connecting to CDP...");
        const browser = await chromium.connectOverCDP('http://localhost:9223', { timeout: 15000 });
        const contexts = browser.contexts();
        let page = contexts[0].pages().find(p => p.title().includes('WhatsApp')) || await contexts[0].newPage();

        // Ensure we are at WhatsApp
        await page.goto('https://web.whatsapp.com', { waitUntil: 'domcontentloaded' });
        
        console.log("Searching for 'Historico operativas'...");
        const searchSelector = 'input[data-tab="3"]';
        await page.waitForSelector(searchSelector, { state: 'visible', timeout: 30000 });
        const searchInput = page.locator(searchSelector).first();
        
        await searchInput.fill('');
        await searchInput.fill('Historico operativas');
        await page.waitForTimeout(2000);
        await searchInput.focus();
        await page.keyboard.press('Enter');
        await page.waitForTimeout(3000);
        
        // Find latest Excel file
        const exportsDir = path.join(__dirname, 'data/exports');
        const files = fs.readdirSync(exportsDir).filter(f => f.endsWith('.xlsx'));
        if (files.length === 0) throw new Error("No Excel file found to send.");
        
        const latestFile = path.join(exportsDir, files[files.length - 1]);
        console.log("Sending file:", latestFile);
        
        const inputSelector = 'input[accept="*"][type="file"]';
        await page.waitForSelector(inputSelector, { state: 'attached', timeout: 10000 });
        await page.setInputFiles(inputSelector, latestFile);
        
        await page.waitForSelector('span[data-icon="send"]', { timeout: 15000 });
        await page.waitForTimeout(1000);
        await page.click('span[data-icon="send"]');
        await page.waitForTimeout(3000);
        
        console.log("Excel sent successfully!");
        
        // Return to main group to leave things as they were
        await searchInput.fill('');
        await searchInput.fill('Registros de ordenes y ciclos');
        await page.waitForTimeout(2000);
        await searchInput.focus();
        await page.keyboard.press('Enter');
        
        await browser.close();
    } catch(err) {
        console.error("Error:", err.message);
        process.exit(1);
    }
})();
