const { chromium } = require('playwright');
(async () => {
  const browser = await chromium.launch({ headless: true });
  const page = await browser.newPage();
  
  // Try to load verified only via URL
  await page.goto('https://p2p.binance.com/en/trade/Banesco/USDT?fiat=VES&publisherType=merchant', { waitUntil: 'networkidle' });
  const html1 = await page.content();
  console.log('Verified Only URL ads count:', (html1.match(/class="css-1m1f8cj"/g) || []).length);
  
  // Try to load all via URL
  await page.goto('https://p2p.binance.com/en/trade/Banesco/USDT?fiat=VES&publisherType=null', { waitUntil: 'networkidle' });
  const html2 = await page.content();
  console.log('All URL ads count:', (html2.match(/class="css-1m1f8cj"/g) || []).length);
  
  await browser.close();
})();
