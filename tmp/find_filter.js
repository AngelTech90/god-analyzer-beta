const { chromium } = require('playwright');
(async () => {
  const browser = await chromium.launch({ headless: true });
  const page = await browser.newPage();
  await page.goto('https://p2p.binance.com/en/trade/Banesco/USDT?fiat=VES', { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(5000); // wait for React
  const html = await page.content();
  
  // Find the exact text 'Verified' and print its surrounding HTML
  const regex = /.{0,100}Verified.{0,100}/g;
  const matches = html.match(regex) || [];
  console.log("Matches for 'Verified':", matches.slice(0, 3));
  
  await browser.close();
})();
