const BrowserSkill = require('../src/skills/browser');

(async () => {
  const { browser, page } = await BrowserSkill.launchHeadless();
  
  try {
    await page.goto('https://p2p.binance.com/en/trade/Mercantil/USDT?fiat=VES', { waitUntil: 'domcontentloaded' });
    console.log("Waiting for merchant name to appear...");
    await page.waitForSelector('a[class*="merchantName"], a[href*="advertiserNo="]', { state: 'attached', timeout: 15000 });
    console.log("Success! Data loaded from API.");
  } catch (e) {
    console.log("Timeout! Stuck on skeletons.");
  }

  await BrowserSkill.close(browser);
})();
