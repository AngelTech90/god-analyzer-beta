const { chromium } = require('playwright');
const fs = require('fs');

(async () => {
  console.log("📸 Test Visual: clickeando el botón y tomando captura...");
  const browser = await chromium.launch({ headless: true });
  const page = await browser.newPage();

  await page.goto('https://p2p.binance.com/en/trade/Banesco/USDT?fiat=VES', { waitUntil: 'domcontentloaded' });
  await page.addStyleTag({ content: '#onetrust-consent-sdk { display: none !important; }' });
  await page.waitForTimeout(6000);

  // Take screenshot before click
  await page.screenshot({ path: 'tmp/before_click.png' });

  const filterBtnSelector = 'button[aria-label="more filter"]';
  const filterBtn = await page.$(filterBtnSelector);
  
  if (filterBtn) {
    console.log("👆 Botón encontrado. Clickeando...");
    await filterBtn.click({ force: true });
    await page.waitForTimeout(2000); // Wait for drawer
    
    // Take screenshot after click
    await page.screenshot({ path: 'tmp/after_click.png' });
    
    const drawerVisible = await page.isVisible('div[aria-label="drawer"]');
    console.log("Visible Drawer?", drawerVisible);
    
    // Let's dump all text from the drawer if visible
    if (drawerVisible) {
      const drawerHtml = await page.$eval('div[aria-label="drawer"]', el => el.innerHTML);
      console.log("HTML del Drawer extraído:", drawerHtml.substring(0, 100));
    }
  } else {
    console.log("❌ Botón 'more filter' NO encontrado en el DOM.");
  }

  await browser.close();
})();
