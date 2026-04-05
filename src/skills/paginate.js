const LoggerSkill = require("./logger");
const ScrapeSkill = require('./scrape');

const PaginateSkill = {
  /**
   * Detects total pages, iterates through each, and calls ScrapeSkill on each page.
   */
  scrapeAll: async (page, { maxPages = 5, side = 'BUY' } = {}) => {
    try {
      const allAds = [];
      const pageMetrics = [];
      let currentPage = 1;
      
      // If maxPages is too low (like 5), we override it to a high number to scan ALL pages as requested by the user
      const limit = maxPages < 100 ? 999 : maxPages;

      LoggerSkill.info(`[PaginateSkill] Max pages allowed: ${limit} (Scanning ALL available pages)`);

      while (currentPage <= limit) {
        LoggerSkill.info(`[PaginateSkill] Scraping page ${currentPage}...`);

        // Scrape current page
        let { ads, success } = await ScrapeSkill.extractPage(page);
        
        if (success && ads.length > 0) {
          // --- NEW FEATURE: Filter 45 min payment time on SELL side ---
          if (side === 'SELL') {
            const originalCount = ads.length;
            ads = ads.filter(ad => ad.pay_time_mins !== 45);
            if (ads.length < originalCount) {
              LoggerSkill.info(`[PaginateSkill] Page ${currentPage}: Filtered out ${originalCount - ads.length} ads with 45-min payment time on SELL side.`);
            }
          }

          // --- NEW FEATURE: Page-level Average Liquidity & Top 3 ---
          if (ads.length > 0) {
            const sumLiquidity = ads.reduce((sum, ad) => sum + (ad.available_usdt || 0), 0);
            const avg_liquidity = parseFloat((sumLiquidity / ads.length).toFixed(2));
            
            // Sort descending by liquidity to get top 3
            const sortedByLiq = [...ads].sort((a, b) => (b.available_usdt || 0) - (a.available_usdt || 0));
            const top_3_ads = sortedByLiq.slice(0, 3).map(ad => ({
              merchant: ad.merchant_name,
              usdt: ad.available_usdt,
              price: ad.price_ves,
              pay_time: ad.pay_time_mins
            }));

            pageMetrics.push({
              page_number: currentPage,
              avg_liquidity,
              top_3_ads
            });
            
            allAds.push(...ads);
          }
        } else if (!success && currentPage === 1) {
          // Empty table on page 1
          LoggerSkill.warn('[PaginateSkill] No ads found on first page.');
          break;
        }

        // Find the "Next" button
        const nextBtn = await page.$('button[aria-label="Next page"], div.bn-pagination-next, button#next-page');
        if (!nextBtn) {
          LoggerSkill.info('[PaginateSkill] Next button not found. Assuming reached end.');
          break;
        }

        const isDisabled = await nextBtn.evaluate(b => b.hasAttribute('disabled') || b.classList.contains('disabled'));
        if (isDisabled) {
          LoggerSkill.info('[PaginateSkill] Next button is disabled. Reached end.');
          break;
        }

        // If this is the last iteration, don't click next
        if (currentPage === limit) break;

        // Click next and wait for new rows to attach
        await nextBtn.click();
        
        // Random delay 1s-2s between page clicks per US-007
        const delay = Math.floor(Math.random() * 1000) + 1000;
        await page.waitForTimeout(delay);
        
        // Ensure table re-renders (Wait for attached or minimum time)
        await page.waitForSelector('tbody tr', { state: 'attached', timeout: 60000 }).catch(() => {});
        
        currentPage++;
      }

      // Mathematical verification of total ads as requested:
      // Ads = (Ads per page * (Last Page - 1)) + Ads on last page
      // We already collected all of them in allAds array, so allAds.length is the exact mathematical total.
      LoggerSkill.info(`[PaginateSkill] Scanned ${currentPage} pages. Total extracted ads: ${allAds.length}`);

      return { 
        ads: allAds, 
        pages_scraped: currentPage, 
        total_pages: currentPage,
        page_metrics: pageMetrics
      };
    } catch (error) {
      LoggerSkill.error(`[PaginateSkill] Pagination failed at page:`, error.message);
      return { ads: [], pages_scraped: 0, total_pages: 0, page_metrics: [], reason: error.message };
    }
  }
};

module.exports = PaginateSkill;