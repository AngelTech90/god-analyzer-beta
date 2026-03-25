const MerchantFilterSkill = {
  /**
   * Toggles the "Verified Merchant Ads only" switch when required by the scan job.
   */
  setVerified: async (page, wantVerified) => {
    try {
      // Click the more filters button without arbitrary timeout
      const filterBtn = await page.waitForSelector('button[aria-label="more filter"]', { timeout: 60000 });
      if (!filterBtn) {
        console.warn('[MerchantFilterSkill] More filters button not found.');
        return { success: false, reason: 'btn_not_found' };
      }
      
      await filterBtn.click();
      
      // Wait for drawer to appear (e.g., div.headline3 containing "More Filters" or similar)
      // Usually, the filter button opens a dropdown/modal with a verified switch inside.
      await page.waitForTimeout(1000); // Allow drawer to animate
      
      // Locate the switch adjacent to "Verified Merchant Ads only"
      // Looking for switch by role
      const switches = await page.$$('div[role="switch"]');
      
      let targetSwitch = null;
      let currentState = null;

      // Identify the switch that controls Verified Merchants
      for (const sw of switches) {
        // Look at parent or sibling text
        const textContext = await page.evaluate(el => {
          let parent = el.parentElement;
          while (parent && parent.innerText.length < 50) {
            if (parent.innerText.toLowerCase().includes('verified') || parent.innerText.toLowerCase().includes('pro')) {
              return parent.innerText;
            }
            parent = parent.parentElement;
          }
          return '';
        }, sw);

        // Fallback: aria-label matching 'switch' and is the first/only switch typically
        if (textContext || switches.length === 1) {
          targetSwitch = sw;
          const ariaChecked = await sw.getAttribute('aria-checked');
          currentState = ariaChecked === 'true';
          break;
        }
      }

      if (!targetSwitch) {
        console.warn('[MerchantFilterSkill] Verified Merchant switch not found in drawer.');
        return { success: false, reason: 'switch_not_found' };
      }

      let toggled = false;
      if ((wantVerified && !currentState) || (!wantVerified && currentState)) {
        await targetSwitch.click();
        toggled = true;
      }

      // Find the apply button
      // Typically button.bn-button__primary containing 'Confirm' or 'Apply'
      const applyBtn = await page.$('button.bn-button__primary');
      if (applyBtn) {
        await applyBtn.click();
      } else {
        // If there's no apply button, it might just close when clicking outside or hitting escape
        await page.keyboard.press('Escape');
      }

      // Wait 2 seconds for table to re-render
      await page.waitForTimeout(2000);

      const finalState = toggled ? wantVerified : currentState;
      console.log(`[MerchantFilterSkill] Verified toggle: wanted=${wantVerified}, final=${finalState}`);

      return { success: true, currentState: finalState ? 'VERIFIED' : 'ALL' };
    } catch (error) {
      console.warn(`[MerchantFilterSkill] Error setting verified filter: ${error.message}`);
      return { success: false, reason: error.message };
    }
  }
};

module.exports = MerchantFilterSkill;