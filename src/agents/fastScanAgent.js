const LoggerSkill = require("../skills/logger");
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
    LoggerSkill.info(`[FastScanAgent] Booting ultra-fast 5s velocity scanner for ${this.config.payment_method} ${this.config.side}...`);
    const { browser, page } = await BrowserSkill.launch();

    try {
      // Navigate once. Binance P2P doesn't auto-update usually, we need to click a refresh button or reload.
      await NavigateSkill.goto(page, this.config.url);
      
      const loop = async () => {
        try {
          LoggerSkill.info('[FastScanAgent] 🔄 Interval fired. Reloading/Refreshing data...');
          // Playwright: click the internal refresh button if it exists, or page.reload()
          const refreshBtn = await page.$('svg[class*="refresh"]'); // Binance often uses an SVG icon with "refresh" in class, or we can just try clicking the refresh icon
          if (refreshBtn) {
            LoggerSkill.info('[FastScanAgent] ♻️ Clicking Binance internal Refresh button...');
            await refreshBtn.click();
            await page.waitForTimeout(1500); // Give it a sec to fetch new data
          } else {
            LoggerSkill.info('[FastScanAgent] 🌐 Refresh button not found, executing page.reload()...');
            await page.reload({ waitUntil: 'domcontentloaded', timeout: 15000 });
            await page.waitForSelector('tbody tr', { timeout: 15000 }).catch(() => LoggerSkill.info('Timeout waiting for table after reload'));
          }

          LoggerSkill.info('[FastScanAgent] 📊 Extracting page 1 data...');
          // We ONLY want page 1, so we just extract right away
          const { ads, success, reason } = await ScrapeSkill.extractPage(page);

          if (!success) {
            LoggerSkill.info(`[FastScanAgent] ❌ Extraction failed: ${reason}`);
          }

          if (success && ads.length > 0) {
            // Calculate Velocity vs 5 seconds ago
            const velocity = VelocitySkill.calculateDelta(this.previousAds, ads);
            
            // Si es la primera iteracion, guardamos y salimos (no hay delta real todavia)
            if (this.previousAds.length === 0) {
              LoggerSkill.info(`[FastScan: ${this.config.side}] 📸 Snapshot base tomado: ${ads.length} ads. Iniciando tracking...`);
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

              LoggerSkill.info(`\n======================================================`);
              LoggerSkill.info(`⏱️  [${this.config.side}] 5s TICK RESULT (Page 1)`);
              LoggerSkill.info(`======================================================`);
              LoggerSkill.info(`⬇️  LIQUIDEZ DRENADA/PERDIDA : ${velocity.usdt_drained.toFixed(2)} USDT`);
              LoggerSkill.info(`⬆️  LIQUIDEZ ENTRANTE/NUEVA  : ${usdt_added.toFixed(2)} USDT`);
              LoggerSkill.info(`------------------------------------------------------`);
              
              if (droppedMerchants.length > 0) {
                LoggerSkill.info(`❌ SE CAYERON (${droppedMerchants.length}): ${droppedMerchants.join(', ')}`);
              }
              if (drainedMerchants.length > 0) {
                LoggerSkill.info(`📉 LE BAJARON LIQUIDEZ A (${drainedMerchants.length}): ${drainedMerchants.join(', ')}`);
              }
              if (newMerchants.length > 0) {
                LoggerSkill.info(`🆕 ENTRARON NUEVOS (${newMerchants.length}): ${newMerchants.join(', ')}`);
              }
              if (velocity.usdt_drained === 0 && usdt_added === 0) {
                LoggerSkill.info(`✅ SIN MOVIMIENTO. Mercado estático.`);
              }
              LoggerSkill.info(`======================================================\n`);

              // Log if there's significant movement
              if (velocity.usdt_drained > 0 || velocity.ads_dropped > 0) {
                LoggerSkill.info(`[FastScan: ${this.config.side}] ⚡ VELOCITY TRIGGER: ${velocity.usdt_drained} USDT drained.`);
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
          LoggerSkill.error('[FastScanAgent] 5s loop error:', scanErr.message);
        }

        // Schedule next tick after the current one completes
        setTimeout(loop, 5000);
      };

      // Start the loop
      loop();
    } catch (error) {
      LoggerSkill.error(`[FastScanAgent] Initialization error:`, error.message);
      await BrowserSkill.close(browser);
    }
  }
}

module.exports = FastScanAgent;