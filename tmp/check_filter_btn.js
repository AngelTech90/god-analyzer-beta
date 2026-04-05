const { chromium } = require('playwright');
(async () => {
  const browser = await chromium.launch({ headless: true });
  const page = await browser.newPage();
  await page.goto('https://p2p.binance.com/en/trade/Banesco/USDT?fiat=VES', { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(5000);
  const btns = await page.$$eval('button', nodes => nodes.map(n => n.innerText).filter(t => t.toLowerCase().includes('filter')));
  console.log("Buttons with Filter:", btns);
  await browser.close();
})();
