const BrowserSkill = require('../src/skills/browser');

(async () => {
  const { browser, page } = await BrowserSkill.launch({ headless: true });
  try {
    await page.goto('https://p2p.binance.com/en/trade/Banesco/USDT?fiat=VES', { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('tbody tr', { state: 'attached', timeout: 15000 });
    await page.waitForTimeout(2000); 

    const trHtml = await page.evaluate(() => document.querySelector('tbody tr').outerHTML);
    const fs = require('fs');
    fs.writeFileSync('tmp/first_row.html', trHtml);
    console.log("HTML de la primera fila guardado.");

  } catch (err) {
    console.error(err);
  } finally {
    await BrowserSkill.close(browser);
  }
})();
