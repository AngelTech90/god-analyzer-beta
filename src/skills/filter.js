const LoggerSkill = require("./logger");
const FilterSkill = {
  /**
   * Types the calculated VES amount into the transaction amount input field
   */
  setAmount: async (page, vesAmount) => {
    try {
      if (!vesAmount) return { success: true };

      const selector = '#C2Csearchamount_searchbox_amount';
      
      // Look for the input field with a max 10s timeout to fail fast on bans
      const input = await page.waitForSelector(selector, { state: 'visible', timeout: 10000 }).catch(() => null);
      if (!input) {
        LoggerSkill.warn(`[FilterSkill] Input field ${selector} not found, continuing without amount filter.`);
        return { success: false, reason: 'not_found' };
      }

      // Read current row count to verify re-render later
      const initialRowCount = await page.evaluate(() => document.querySelectorAll('tbody tr').length);

      // Robust retry loop to handle React unmounting the input while trying to fill it
      const amountStr = vesAmount.toString();
      let retries = 3;
      let fillSuccess = false;
      
      while (retries > 0 && !fillSuccess) {
        try {
          // Re-query the locator every attempt in case the DOM node was destroyed and recreated
          const freshInput = page.locator(selector).first();
          await freshInput.waitFor({ state: 'visible', timeout: 5000 });
          await freshInput.fill(amountStr, { force: true });
          fillSuccess = true;
        } catch (e) {
          retries--;
          if (retries === 0) return { success: false, reason: `Input detach loop failed: ${e.message}` };
          await page.waitForTimeout(800); // Give React time to stabilize the new node
        }
      }

      // After typing, you usually have to press enter or click outside to trigger the search
      // Clicking a "Search" button is safer. Let's look for the search button next to it.
      const searchBtn = await page.$('#C2Csearchamount_btn_search');
      if (searchBtn) {
        await searchBtn.click();
      } else {
        await page.keyboard.press('Enter');
      }

      // Wait 2 seconds for table to re-render
      await page.waitForTimeout(2000);

      // Verify the table re-rendered by checking rows
      const newRowCount = await page.evaluate(() => document.querySelectorAll('tbody tr').length);
      
      LoggerSkill.info(`[FilterSkill] Applied amount filter: ${amountStr} VES (Rows: ${initialRowCount} -> ${newRowCount})`);
      
      return { success: true };
    } catch (error) {
      LoggerSkill.warn(`[FilterSkill] Failed to set amount filter: ${error.message}`);
      return { success: false, reason: error.message };
    }
  }
};

module.exports = FilterSkill;