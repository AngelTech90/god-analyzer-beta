const BrowserSkill = require('./src/skills/browser');
const FilterSkill = require('./src/skills/filter');
const MerchantFilterSkill = require('./src/skills/merchantFilter');
const ScrapeSkill = require('./src/skills/scrape');

(async () => {
  const { browser, page } = await BrowserSkill.launch();
  try {
    await page.goto('https://p2p.binance.com/en/trade/Banesco/USDT?fiat=VES', { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('tbody tr', { state: 'attached', timeout: 15000 }).catch(()=>{});
    
    // Type 100,000 using the new fill method
    const fRes = await FilterSkill.setAmount(page, 100000);
    console.log("Filter result:", fRes);
    
    // Set Verified True
    const mRes = await MerchantFilterSkill.setVerified(page, true);
    console.log("Merchant result:", mRes);
    
    // Scrape
    const { ads } = await ScrapeSkill.extractPage(page);
    console.log(`Found ${ads.length} ads for Verified + 100000 VES`);
    if (ads.length > 0) console.log(ads[0].merchant_name);
  } catch(e) { console.error(e) } finally {
    await BrowserSkill.close(browser);
  }
})();
