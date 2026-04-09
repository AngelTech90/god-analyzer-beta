const { chromium } = require('playwright');
const MerchantFilterSkill = require('../src/skills/merchantFilter.js');

(async () => {
  const browser = await chromium.launch({ headless: true });
  const page = await browser.newPage();
  
  await page.addInitScript(() => {
    const style = document.createElement('style');
    style.innerHTML = '#onetrust-consent-sdk, .ot-sdk-container { display: none !important; pointer-events: none !important; }';
    document.head.appendChild(style);
  });
  
  await page.goto('https://p2p.binance.com/en/trade/Banesco/USDT?fiat=VES', { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(6000);

  console.log("Apagando filtro...");
  const res1 = await MerchantFilterSkill.setVerified(page, false);
  console.log("Res 1:", res1);
  
  await page.waitForTimeout(2000);
  
  console.log("Encendiendo filtro...");
  const res2 = await MerchantFilterSkill.setVerified(page, true);
  console.log("Res 2:", res2);

  await browser.close();
})();
