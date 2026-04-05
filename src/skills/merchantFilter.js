const LoggerSkill = require("./logger");

const MerchantFilterSkill = {
  /**
   * Abre el drawer de filtros de Binance, busca el switch de "Verified Merchant Ads only",
   * lo ajusta según wantVerified (true/false), aplica y cierra el modal usando los
   * selectores exactos del DOM de Binance provistos por el usuario.
   */
  setVerified: async (page, wantVerified) => {
    try {
      // 1. Click en el botón de More Filters
      const filterBtnSelector = 'button[aria-label="more filter"]';
      const filterBtn = await page.waitForSelector(filterBtnSelector, { state: 'visible', timeout: 8000 }).catch(() => null);
      
      if (!filterBtn) {
        LoggerSkill.warn('[MerchantFilterSkill] Botón de filtros no encontrado. Intentando continuar...');
        return { success: false, reason: 'btn_not_found' };
      }
      
      await filterBtn.click();
      
      // Esperar a que el Drawer (modal) se anime y aparezca
      const drawerSelector = 'div[aria-label="drawer"]';
      await page.waitForSelector(drawerSelector, { state: 'visible', timeout: 5000 });
      
      // 2. Ubicar el switch exacto
      const switchSelector = 'div[aria-label="drawer"] div[role="switch"]';
      const targetSwitch = await page.waitForSelector(switchSelector, { state: 'visible', timeout: 5000 }).catch(() => null);

      if (!targetSwitch) {
        LoggerSkill.warn('[MerchantFilterSkill] Switch de Verificado no encontrado en el drawer.');
        await page.keyboard.press('Escape'); // Cerrar drawer
        return { success: false, reason: 'switch_not_found' };
      }

      const ariaChecked = await targetSwitch.getAttribute('aria-checked');
      const currentState = ariaChecked === 'true';

      let toggled = false;
      if ((wantVerified && !currentState) || (!wantVerified && currentState)) {
        await targetSwitch.click();
        toggled = true;
        await page.waitForTimeout(500); // Pequeña pausa tras el click
      }

      // 3. Click en Apply
      const applyBtnSelector = 'div[aria-label="drawer"] button.bn-button__primary';
      const applyBtn = await page.$(applyBtnSelector);
      
      if (applyBtn) {
        await applyBtn.click();
        await page.waitForTimeout(1000); // Esperar que aplique y cierre
      } else {
        LoggerSkill.warn('[MerchantFilterSkill] Botón Apply no encontrado.');
      }

      // 4. Cerrar el modal clickeando la X (SVG role="button") si sigue abierto
      const closeSvgSelector = 'div[aria-label="drawer"] svg[role="button"]';
      const closeBtn = await page.$(closeSvgSelector);
      if (closeBtn) {
        const isVisible = await closeBtn.isVisible().catch(() => false);
        if (isVisible) {
          await closeBtn.click();
          await page.waitForTimeout(500);
        }
      }

      const finalState = toggled ? wantVerified : currentState;
      return { success: true, currentState: finalState ? 'VERIFIED' : 'ALL' };

    } catch (error) {
      LoggerSkill.warn(`[MerchantFilterSkill] Error general: ${error.message}`);
      await page.keyboard.press('Escape').catch(() => {});
      return { success: false, reason: error.message };
    }
  }
};

module.exports = MerchantFilterSkill;