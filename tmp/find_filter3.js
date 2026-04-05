const { chromium } = require('playwright');
(async () => {
  const browser = await chromium.launch({ headless: true });
  const page = await browser.newPage();
  await page.goto('https://p2p.binance.com/en/trade/Banesco/USDT?fiat=VES', { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(5000);
  
  const switches = await page.$$('div[role="switch"], div[role="checkbox"]');
  for (let i = 0; i < switches.length; i++) {
    const s = switches[i];
    const outer = await s.evaluate(el => el.outerHTML);
    const parentOuter = await s.evaluate(el => el.parentElement.outerHTML);
    console.log(`Switch ${i} outerHTML: ${outer.substring(0, 150)}`);
    console.log(`Switch ${i} parent: ${parentOuter.substring(0, 150)}`);
  }
  
  await browser.close();
})();
