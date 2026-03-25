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
    const { url, payment_method, side, trade_type, merchant_filter, ves_amount, max_pages } = this.config;

    try {
      console.log(`[ScanAgent] Starting job: ${payment_method} | ${side} | ${trade_type} | ${merchant_filter}`);
      
      const browserState = await BrowserSkill.launch();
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
          if (!filterRes.success) console.warn(`[ScanAgent] Amount filter issue: ${filterRes.reason}`);
        }

        // Merchant Filter (Verified/All)
        const wantVerified = merchant_filter === 'VERIFIED';
        const merchRes = await MerchantFilterSkill.setVerified(page, wantVerified);
        if (!merchRes.success) console.warn(`[ScanAgent] Merchant filter issue: ${merchRes.reason}`);
      }

      // 3. Paginate & Scrape
      const { ads, pages_scraped, total_pages, reason } = await PaginateSkill.scrapeAll(page, { maxPages: max_pages });
      
      if (ads.length === 0 && reason) {
        throw new Error(`Scraping failed or no ads: ${reason}`);
      }

      // 4. Calculate Liquidity for this specific scan
      const liquidity = LiquiditySkill.compute(ads);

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
        pages_scraped
      });

      if (snapshotId && ads.length > 0) {
        StorageSkill.insertAds(snapshotId, ads);
      }

      console.log(`[ScanAgent] Completed: ${payment_method} | ${side} | Ads: ${ads.length} | USDT: ${liquidity.total_usdt}`);

      return { ads, snapshot_id: snapshotId, liquidity, config: this.config };

    } catch (error) {
      console.error(`[ScanAgent] Error in ${payment_method} ${side}:`, error.message);
      
      if (retries > 0) {
        console.log(`[ScanAgent] Retrying... (${retries} left)`);
        await BrowserSkill.close(browser);
        return await this.execute(retries - 1);
      } else {
        console.error(`[ScanAgent] Max retries reached for ${payment_method} ${side}`);
        return { ads: [], snapshot_id: null, liquidity: LiquiditySkill.compute([]), config: this.config, error: error.message };
      }
    } finally {
      await BrowserSkill.close(browser);
    }
  }
}

module.exports = ScanAgent;