const { chromium } = require('playwright');
(async () => {
  const browser = await chromium.connectOverCDP('http://localhost:9222', { timeout: 15000 }).catch(e => null);
  if (!browser) {
    console.log("No CDP connection");
    process.exit(0);
  }
  const contexts = browser.contexts();
  for (const context of contexts) {
    for (const page of context.pages()) {
      const url = await page.url();
      if (url.includes('binance')) {
        const title = await page.title();
        console.log("Title:", title);
        const html = await page.content();
        console.log("Has Cloudflare?", html.includes('cloudflare') || html.includes('Just a moment'));
      }
    }
  }
  process.exit(0);
})();
