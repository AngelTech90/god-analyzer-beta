const { chromium } = require('playwright');
(async () => {
  const browser = await chromium.launch({ headless: true });
  const page = await browser.newPage();
  await page.goto('https://p2p.binance.com/en/trade/Banesco/USDT?fiat=VES', { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(5000);
  
  const btns = await page.$$('button');
  for (const btn of btns) {
    const text = await btn.innerText();
    if (text.toLowerCase().includes('filter')) {
      await btn.click();
      await page.waitForTimeout(2000);
      break;
    }
  }
  
  const html = await page.content();
  const dropdownTexts = await page.$$eval('div', nodes => nodes.map(n => n.innerText).filter(t => t && t.includes('Verified')));
  console.log("Dropdown texts:", dropdownTexts.slice(0, 1));
  await browser.close();
})();
