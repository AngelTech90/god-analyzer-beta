const BrowserSkill = require('../src/skills/browser');
const NavigateSkill = require('../src/skills/navigate');
const ScrapeSkill = require('../src/skills/scrape');
const FilterSkill = require('../src/skills/filter');

const targets = [
  { name: 'BLOCK BDV BUY (Oferta)', url: 'https://p2p.binance.com/en/blockTrade/buy?fiat=VES&payment=BANK&asset=USDT', type: 'BLOCK' },
  { name: 'BLOCK BDV SELL (Demanda)', url: 'https://p2p.binance.com/en/blockTrade/sell?fiat=VES&payment=all-payments&asset=USDT', type: 'BLOCK' },
  
  { name: 'BLOCK BANESCO BUY (Oferta)', url: 'https://p2p.binance.com/en/blockTrade/buy?fiat=VES&payment=all-payments&asset=USDT', type: 'BLOCK' },
  { name: 'BLOCK BANESCO SELL (Demanda)', url: 'https://p2p.binance.com/en/blockTrade/sell?fiat=VES&payment=Banesco&asset=USDT', type: 'BLOCK' },
  
  { name: 'NORMAL BANESCO BUY', url: 'https://p2p.binance.com/en/trade/Banesco/USDT?fiat=VES', type: 'NORMAL', amount: 100000 },
  { name: 'NORMAL BANESCO SELL', url: 'https://p2p.binance.com/en/trade/sell/USDT?fiat=VES&payment=Banesco', type: 'NORMAL', amount: 5000 },
  
  { name: 'NORMAL MERCANTIL BUY', url: 'https://p2p.binance.com/en/trade/Mercantil/USDT?fiat=VES', type: 'NORMAL', amount: 100000 },
  { name: 'NORMAL MERCANTIL SELL', url: 'https://p2p.binance.com/en/trade/sell/USDT?fiat=VES&payment=Mercantil', type: 'NORMAL', amount: 5000 },
  
  { name: 'NORMAL PROVINCIAL BUY', url: 'https://p2p.binance.com/en/trade/Provincial/USDT?fiat=VES', type: 'NORMAL', amount: 100000 },
  { name: 'NORMAL PROVINCIAL SELL', url: 'https://p2p.binance.com/en/trade/sell/USDT?fiat=VES&payment=Provincial', type: 'NORMAL', amount: 5000 },
  
  { name: 'NORMAL BANCAMIGA BUY', url: 'https://p2p.binance.com/en/trade/Bancamiga/USDT?fiat=VES', type: 'NORMAL', amount: 100000 },
  { name: 'NORMAL BANCAMIGA SELL', url: 'https://p2p.binance.com/en/trade/sell/USDT?fiat=VES&payment=Bancamiga', type: 'NORMAL', amount: 5000 }
];

(async () => {
  console.log("=== INICIANDO TEST SECUENCIAL HEADLESS (1 TAB) ===\n");
  const { browser, page } = await BrowserSkill.launchHeadless();

  await page.addInitScript(() => {
    const style = document.createElement('style');
    style.innerHTML = '#onetrust-consent-sdk, .ot-sdk-container { display: none !important; pointer-events: none !important; }';
    document.head.appendChild(style);
  });

  for (const t of targets) {
    console.log(`▶️ Escaneando: ${t.name}`);
    
    try {
      await NavigateSkill.goto(page, t.url);
      
      if (t.type === 'NORMAL' && t.amount) {
        await FilterSkill.setAmount(page, t.amount);
      }

      const { ads } = await ScrapeSkill.extractPage(page);
      
      console.log(`   ✅ Extraídos: ${ads.length} anuncios`);
      if (ads.length > 0) {
        ads.slice(0, 2).forEach((ad, i) => {
          console.log(`      ${i+1}. ${ad.merchant_name} | Precio: ${ad.price_ves} VES | Disp: ${ad.available_usdt} USDT`);
        });
      }
    } catch (e) {
      console.log(`   ❌ Error: ${e.message}`);
    }
  }

  await BrowserSkill.close(browser);
  console.log("\n=== TEST COMPLETADO EXITOSAMENTE ===");
})();
