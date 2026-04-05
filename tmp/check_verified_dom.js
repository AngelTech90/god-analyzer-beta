const { chromium } = require('playwright');
(async () => {
  const browser = await chromium.connectOverCDP('http://127.0.0.1:9222', { timeout: 15000 });
  const contexts = browser.contexts();
  let waPage = null;
  for (const context of contexts) {
    for (const page of context.pages()) {
      if ((await page.url()).includes('binance')) { waPage = page; break; }
    }
  }
  if (!waPage) { console.log('No Binance page found'); process.exit(0); }
  
  const html = await waPage.content();
  console.log('Page has verified text?', html.includes('Verified'));
  
  process.exit(0);
})();
