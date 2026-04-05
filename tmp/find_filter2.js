const { chromium } = require('playwright');
(async () => {
  const browser = await chromium.launch({ headless: true });
  const page = await browser.newPage();
  await page.goto('https://p2p.binance.com/en/trade/Banesco/USDT?fiat=VES', { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(5000);
  
  const locators = await page.locator('label').allInnerTexts();
  console.log("Labels:", locators);
  
  const divRoles = await page.locator('div[role="switch"], div[role="checkbox"]').allInnerTexts();
  console.log("Switches/Checkboxes:", divRoles.length);
  
  await browser.close();
})();
