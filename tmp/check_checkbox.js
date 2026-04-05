const { chromium } = require('playwright');
(async () => {
  const browser = await chromium.launch({ headless: false }); // Launch headed to bypass captcha potentially? No, just try
  const page = await browser.newPage();
  await page.goto('https://p2p.binance.com/en/trade/Banesco/USDT?fiat=VES', { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(5000);
  const labels = await page.$$eval('label', nodes => nodes.map(n => n.innerText).filter(t => t.toLowerCase().includes('verif') || t.toLowerCase().includes('merchant')));
  console.log("Labels with Verified/Merchant:", labels);
  await browser.close();
})();
