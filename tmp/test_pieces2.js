const BrowserSkill = require('../src/skills/browser');
const NavigateSkill = require('../src/skills/navigate');
const ScrapeSkill = require('../src/skills/scrape');

(async () => {
  const { browser, page } = await BrowserSkill.launchHeadless();

  await page.addInitScript(() => {
    const style = document.createElement('style');
    style.innerHTML = '#onetrust-consent-sdk, .ot-sdk-container { display: none !important; pointer-events: none !important; }';
    document.head.appendChild(style);
  });

  // TEST 1
  console.log("Navigating to Banesco BUY...");
  await NavigateSkill.goto(page, 'https://p2p.binance.com/en/trade/Banesco/USDT?fiat=VES');
  const res1 = await ScrapeSkill.extractPage(page);
  console.log("Res1:", res1.ads.length, res1.reason);

  // TEST 3
  console.log("Navigating to Blocks All-Payments...");
  await NavigateSkill.goto(page, 'https://p2p.binance.com/en/blockTrade/sell?fiat=VES&payment=all-payments&asset=USDT');
  const res3 = await ScrapeSkill.extractPage(page);
  console.log("Res3:", res3.ads.length, res3.reason);

  await BrowserSkill.close(browser);
})();
