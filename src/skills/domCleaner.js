const LoggerSkill = require('./logger');

const DOMCleanerSkill = {
  /**
   * Injects CSS into the page to hide unnecessary UI elements (sidebar, backgrounds).
   * This reduces RAM usage and visual clutter for the bot's dedicated Chrome profile.
   */
  cleanWhatsAppDOM: async (page) => {
    try {
      await page.evaluate(() => {
        // Prevent injecting multiple times
        if (document.getElementById('bot-clean-style')) return;

        const style = document.createElement('style');
        style.id = 'bot-clean-style';
        style.innerHTML = `
          /* Hide Sidebar (Left Panel) */
          #side { display: none !important; }
          
          /* Darken header and remove borders */
          header { background-color: #111 !important; border: none !important; }
          
          /* Remove background images from chat */
          div[style*="background-image"] { background-image: none !important; background-color: #0c1317 !important; }
          
          /* Hide empty chat intro graphic */
          [data-asset-intro-image-light] { display: none !important; }
          
          /* Adjust flex layout so the chat takes full width */
          .app-wrapper-web .two > div:first-child { flex: 0 0 0px !important; }
        `;
        document.head.appendChild(style);
      });
      LoggerSkill.info("[DOMCleanerSkill] WhatsApp DOM cleared of visual clutter.");
      return true;
    } catch (err) {
      LoggerSkill.warn(`[DOMCleanerSkill] Failed to clean DOM: ${err.message}`);
      return false;
    }
  },

  /**
   * Temporarily removes the CSS injection so the bot can interact with hidden elements 
   * (like the search bar or chat list).
   */
  restoreWhatsAppDOM: async (page) => {
    try {
      await page.evaluate(() => {
        const style = document.getElementById('bot-clean-style');
        if (style) {
          style.remove();
        }
      });
      LoggerSkill.info("[DOMCleanerSkill] WhatsApp DOM restored for interaction.");
      return true;
    } catch (err) {
      LoggerSkill.warn(`[DOMCleanerSkill] Failed to restore DOM: ${err.message}`);
      return false;
    }
  }
};

module.exports = DOMCleanerSkill;