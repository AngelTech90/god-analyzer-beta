const BrowserSkill = require('../skills/browser');
const NavigateSkill = require('../skills/navigate');
const ScrapeSkill = require('../skills/scrape');
const VelocitySkill = require('../skills/velocity');
const StorageSkill = require('../skills/storage');

class FastScanAgent {
  constructor(config) {
    this.config = config; // { url, payment_method, side }
    this.previousAds = [];
  }

  async runContinuousLoop() {
    console.log(`[FastScanAgent] Booting ultra-fast 5s velocity scanner for ${this.config.payment_method} ${this.config.side}...`);
    const { browser, page } = await BrowserSkill.launch();

    try {
      // Navigate once. Binance P2P doesn't auto-update usually, we need to click a refresh button or reload.
      await NavigateSkill.goto(page, this.config.url);
      
      const loop = async () => {
        try {
          console.log('[FastScanAgent] 🔄 Interval fired. Reloading/Refreshing data...');
          // Playwright: click the internal refresh button if it exists, or page.reload()
          const refreshBtn = await page.$('svg[class*="refresh"]'); // Binance often uses an SVG icon with "refresh" in class, or we can just try clicking the refresh icon
          if (refreshBtn) {
            console.log('[FastScanAgent] ♻️ Clicking Binance internal Refresh button...');
            await refreshBtn.click();
            await page.waitForTimeout(1500); // Give it a sec to fetch new data
          } else {
            console.log('[FastScanAgent] 🌐 Refresh button not found, executing page.reload()...');
            await page.reload({ waitUntil: 'domcontentloaded', timeout: 15000 });
            await page.waitForSelector('tbody tr', { timeout: 15000 }).catch(() => console.log('Timeout waiting for table after reload'));
          }

          console.log('[FastScanAgent] 📊 Extracting page 1 data...');
          // We ONLY want page 1, so we just extract right away
          const { ads, success, reason } = await ScrapeSkill.extractPage(page);

          if (!success) {
            console.log(`[FastScanAgent] ❌ Extraction failed: ${reason}`);
          }

          if (success && ads.length > 0) {
            // Calculate Velocity vs 5 seconds ago
            const velocity = VelocitySkill.calculateDelta(this.previousAds, ads);
            
            // Si es la primera iteracion, guardamos y salimos (no hay delta real todavia)
            if (this.previousAds.length === 0) {
              console.log(`[FastScan: ${this.config.side}] 📸 Snapshot base tomado: ${ads.length} ads. Iniciando tracking...`);
              this.previousAds = ads;
              // No llamo a setTimeout aca, lo hace al final del try-catch
            } else {

              // Calculate incoming liquidity from the details array
              let usdt_added = 0;
              const newMerchants = [];
              const droppedMerchants = [];
              const drainedMerchants = [];

              velocity.details.forEach(detail => {
                if (detail.event === 'ENTERED_PAGE_1') {
                  usdt_added += detail.usdt;
                  newMerchants.push(detail.merchant);
                } else if (detail.event === 'LEFT_PAGE_1') {
                  droppedMerchants.push(detail.merchant);
                } else if (detail.event === 'DRAINED') {
                  drainedMerchants.push(detail.merchant);
                }
              });

              console.log(`\n======================================================`);
              console.log(`⏱️  [${this.config.side}] 5s TICK RESULT (Page 1)`);
              console.log(`======================================================`);
              console.log(`⬇️  LIQUIDEZ DRENADA/PERDIDA : ${velocity.usdt_drained.toFixed(2)} USDT`);
              console.log(`⬆️  LIQUIDEZ ENTRANTE/NUEVA  : ${usdt_added.toFixed(2)} USDT`);
              console.log(`------------------------------------------------------`);
              
              if (droppedMerchants.length > 0) {
                console.log(`❌ SE CAYERON (${droppedMerchants.length}): ${droppedMerchants.join(', ')}`);
              }
              if (drainedMerchants.length > 0) {
                console.log(`📉 LE BAJARON LIQUIDEZ A (${drainedMerchants.length}): ${drainedMerchants.join(', ')}`);
              }
              if (newMerchants.length > 0) {
                console.log(`🆕 ENTRARON NUEVOS (${newMerchants.length}): ${newMerchants.join(', ')}`);
              }
              if (velocity.usdt_drained === 0 && usdt_added === 0) {
                console.log(`✅ SIN MOVIMIENTO. Mercado estático.`);
              }
              console.log(`======================================================\n`);

              // Log if there's significant movement
              if (velocity.usdt_drained > 0 || velocity.ads_dropped > 0) {
                console.log(`[FastScan: ${this.config.side}] ⚡ VELOCITY TRIGGER: ${velocity.usdt_drained} USDT drained.`);
                StorageSkill.insertVelocityMetrics({
                  timestamp: new Date().toISOString(),
                  payment_method: this.config.payment_method,
                  trade_type: 'NORMAL',
                  side: this.config.side,
                  usdt_drained: velocity.usdt_drained,
                  ads_dropped: velocity.ads_dropped,
                  ads_added: velocity.ads_added
                });
              }

              // Update state
              this.previousAds = ads;
            }
          }
        } catch (scanErr) {
          console.error('[FastScanAgent] 5s loop error:', scanErr.message);
        }

        // Schedule next tick after the current one completes
        setTimeout(loop, 5000);
      };

      // Start the loop
      loop();
    } catch (error) {
      console.error(`[FastScanAgent] Initialization error:`, error.message);
      await BrowserSkill.close(browser);
    }
  }
}

module.exports = FastScanAgent;