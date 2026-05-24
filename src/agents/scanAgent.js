const LoggerSkill = require("../skills/logger");
const BrowserSkill = require('../skills/browser');
const NavigateSkill = require('../skills/navigate');
const FilterSkill = require('../skills/filter');
const MerchantFilterSkill = require('../skills/merchantFilter');
const PaginateSkill = require('../skills/paginate');
const LiquiditySkill = require('../skills/liquidity');
const StorageSkill = require('../skills/storage');

class ScanAgent {
  constructor(config) {
    this.config = config; // { url, payment_method, side, trade_type, merchant_filter, ves_amount, max_pages }
  }

  async execute(retries = 2) {
    let browser, page;
    const { url, payment_method, side, trade_type, merchant_filter, ves_amount, max_pages, use_headless } = this.config;

    try {
      LoggerSkill.info(`[ScanAgent] Starting job: ${payment_method} | ${side} | ${trade_type} | ${merchant_filter}${this.config.proxy_url ? ` | Proxy: ${this.config.proxy_url}` : ''}`);
      
      const browserState = use_headless ? await BrowserSkill.launchHeadless(this.config.proxy_url) : await BrowserSkill.launch();
      browser = browserState.browser;
      page = browserState.page;

      // 1. Navigate
      const navRes = await NavigateSkill.goto(page, url);
      if (!navRes.success) throw new Error(`Navigation failed: ${navRes.reason}`);

      // 2. Filters (Only for NORMAL trades)
      if (trade_type === 'NORMAL') {
        // Amount Filter
        if (ves_amount) {
          const filterRes = await FilterSkill.setAmount(page, ves_amount);
          if (!filterRes.success) LoggerSkill.warn(`[ScanAgent] Amount filter issue: ${filterRes.reason}`);
        }

        // Merchant Filter (Verified/All)
        const wantVerified = merchant_filter === 'VERIFIED';
        const merchRes = await MerchantFilterSkill.setVerified(page, wantVerified);
        if (!merchRes.success) LoggerSkill.warn(`[ScanAgent] Merchant filter issue: ${merchRes.reason}`);
      }

      // 3. Paginate & Scrape
      const { ads, pages_scraped, total_pages, page_metrics, reason } = await PaginateSkill.scrapeAll(page, { maxPages: max_pages, side });
      
      if (ads.length === 0 && reason) {
        throw new Error(`Scraping failed or no ads: ${reason}`);
      }

      // 4. Calculate Liquidity for this specific scan
      const liquidity = LiquiditySkill.compute(ads);

      // Compute global average liquidity per page
      const globalAvg = page_metrics && page_metrics.length > 0 
        ? page_metrics.reduce((sum, m) => sum + m.avg_liquidity, 0) / page_metrics.length 
        : 0;

      // 5. Store Snapshot and Ads
      const snapshotId = StorageSkill.insertSnapshot({
        snapshot_ts: new Date().toISOString(),
        payment_method,
        trade_type,
        side,
        merchant_filter,
        ves_filter_amount: ves_amount || null,
        total_ads: ads.length,
        total_usdt: liquidity.total_usdt,
        avg_price: liquidity.avg_price,
        min_price: liquidity.min_price,
        max_price: liquidity.max_price,
        pages_scraped,
        global_avg_liquidity_per_page: parseFloat(globalAvg.toFixed(2))
      });

      if (snapshotId && ads.length > 0) {
        StorageSkill.insertAds(snapshotId, ads);
      }

      if (snapshotId && page_metrics && page_metrics.length > 0) {
        StorageSkill.insertPageMetrics(snapshotId, page_metrics);
      }

      LoggerSkill.info(`[ScanAgent] Completed: ${payment_method} | ${side} | Ads: ${ads.length} | USDT: ${liquidity.total_usdt}`);

      return { ads, snapshot_id: snapshotId, liquidity, config: this.config };

    } catch (error) {
      LoggerSkill.error(`[ScanAgent] Error in ${payment_method} ${side}:`, error.message);
      
      if (retries > 0) {
        LoggerSkill.info(`[ScanAgent] Retrying... (${retries} left)`);
        await BrowserSkill.close(browser, page);
        return await this.execute(retries - 1);
      } else {
        LoggerSkill.error(`[ScanAgent] Max retries reached for ${payment_method} ${side}`);
        return { ads: [], snapshot_id: null, liquidity: LiquiditySkill.compute([]), config: this.config, error: error.message };
      }
    } finally {
      await BrowserSkill.close(browser, page);
    }
  }
}

module.exports = ScanAgent;