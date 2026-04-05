const LoggerSkill = require("./logger");
const NavigateSkill = {
  /**
   * Loads target URL and waits for the table to render
   */
  goto: async (page, url) => {
    try {
      LoggerSkill.info(`[NavigateSkill] Navigating to: ${url}`);
      // Wait until domcontentloaded (networkidle often times out on Binance)
      await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 30000 });

      // Wait for table rows to be attached, but don't fail if they don't appear (empty table)
      try {
        await page.waitForSelector('tbody tr', { state: 'attached', timeout: 60000 });
      } catch (timeoutErr) {
        LoggerSkill.warn(`[NavigateSkill] Table rows not found within timeout (maybe empty table). URL: ${url}`);
      }

      // Add random human-like delay between 1.5s and 3s before any interaction
      const delay = Math.floor(Math.random() * 1500) + 1500;
      await page.waitForTimeout(delay);

      return { success: true, pageHandle: page };
    } catch (error) {
      LoggerSkill.error(`[NavigateSkill] Failed to load table at ${url}:`, error.message);
      return { success: false, reason: error.name === 'TimeoutError' ? 'timeout' : error.message };
    }
  }
};

module.exports = NavigateSkill;