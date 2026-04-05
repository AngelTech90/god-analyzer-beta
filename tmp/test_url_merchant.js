const { chromium } = require('playwright');
const ScrapeSkill = require('../src/skills/scrape.js');
(async () => {
  const browser = await chromium.launch({ headless: true });
  const page = await browser.newPage();
  
  await page.goto('https://p2p.binance.com/en/trade/Banesco/USDT?fiat=VES&publisherType=merchant', { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(5000);
  let res1 = await ScrapeSkill.extractPage(page);
  console.log('Verified Only Ads:', res1.ads.length);
  
  await page.goto('https://p2p.binance.com/en/trade/Banesco/USDT?fiat=VES&publisherType=null', { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(5000);
  let res2 = await ScrapeSkill.extractPage(page);
  console.log('All Ads:', res2.ads.length);
  
  await browser.close();
})();
