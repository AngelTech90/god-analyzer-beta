const LoggerSkill = require("./logger");

const MerchantFilterSkill = {
  setVerified: async (page, wantVerified) => {
    try {
      const filterBtnSelector = 'button[aria-label="more filter"]';
      // Esperar a que el botón esté presente y obtener el ElementHandle
      const filterBtn = await page.waitForSelector(filterBtnSelector, { state: 'attached', timeout: 8000 }).catch(() => null);
      
      if (!filterBtn) {
        LoggerSkill.warn('[MerchantFilterSkill] Botón de filtros no encontrado.');
        return { success: false, reason: 'btn_not_found' };
      }
      
      // Click con force en el ElementHandle (esto demostró ser infalible en el test aislado)
      await filterBtn.click({ force: true });
      
      const drawerSelector = 'div[aria-label="drawer"]';
      await page.waitForSelector(drawerSelector, { state: 'visible', timeout: 5000 });
      
      const switchSelector = 'div[aria-label="drawer"] div[role="switch"]';
      const targetSwitch = await page.waitForSelector(switchSelector, { state: 'visible', timeout: 5000 }).catch(() => null);

      if (!targetSwitch) {
        LoggerSkill.warn('[MerchantFilterSkill] Switch no encontrado en el drawer.');
        await page.keyboard.press('Escape'); 
        return { success: false, reason: 'switch_not_found' };
      }

      const ariaChecked = await targetSwitch.getAttribute('aria-checked');
      const currentState = ariaChecked === 'true';

      let toggled = false;
      if ((wantVerified && !currentState) || (!wantVerified && currentState)) {
        await targetSwitch.click({ force: true });
        toggled = true;
        await page.waitForTimeout(500); 
      }

      const applyBtnSelector = 'div[aria-label="drawer"] button.bn-button__primary';
      const applyBtn = await page.$(applyBtnSelector);
      
      if (applyBtn) {
        await applyBtn.click({ force: true });
        await page.waitForTimeout(1000); 
      }

      const closeSvgSelector = 'div[aria-label="drawer"] svg[role="button"]';
      const closeBtn = await page.$(closeSvgSelector);
      if (closeBtn) {
        const isVisible = await closeBtn.isVisible().catch(() => false);
        if (isVisible) {
          await closeBtn.click({ force: true });
          await page.waitForTimeout(500);
        }
      }

      const finalState = toggled ? wantVerified : currentState;
      return { success: true, currentState: finalState ? 'VERIFIED' : 'ALL' };

    } catch (error) {
      LoggerSkill.warn(`[MerchantFilterSkill] Error forzando filtro: ${error.message}`);
      await page.keyboard.press('Escape').catch(() => {});
      return { success: false, reason: error.message };
    }
  }
};

module.exports = MerchantFilterSkill;