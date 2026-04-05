const BrowserSkill = require('../src/skills/browser');
(async () => {
  const { browser, page } = await BrowserSkill.launchHeadless();
  await page.goto('https://p2p.binance.com/blockTrade/buy?fiat=VES&payment=BANK&asset=USDT', { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(5000);
  console.log("Title:", await page.title());
  
  const hasRows = await page.evaluate(() => document.querySelectorAll('tbody tr').length);
  console.log("Filas encontradas:", hasRows);
  
  await BrowserSkill.close(browser);
})();
