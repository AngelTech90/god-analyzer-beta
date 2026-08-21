const { chromium } = require('playwright');
const LoggerSkill = require('./logger');
const DOMCleanerSkill = require('./domCleaner');

const WhatsappSkill = {
  browser: null,
  waPage: null,
  messageQueue: [],
  isProcessingQueue: false,
  MAX_QUEUE_SIZE: 50,

  enqueueMessage: (message, chatName = null) => {
    if (WhatsappSkill.messageQueue.length >= WhatsappSkill.MAX_QUEUE_SIZE) {
      LoggerSkill.warn('[WhatsappSkill] Queue full, dropping oldest message');
      WhatsappSkill.messageQueue.shift();
    }
    WhatsappSkill.messageQueue.push({ message, chatName });
    if (!WhatsappSkill.isProcessingQueue) {
      WhatsappSkill.processQueue();
    }
  },

  processQueue: async () => {
    if (WhatsappSkill.messageQueue.length === 0) {
      WhatsappSkill.isProcessingQueue = false;
      return;
    }

    WhatsappSkill.isProcessingQueue = true;
    const { message, chatName } = WhatsappSkill.messageQueue.shift();

    try {
      await WhatsappSkill.sendMessage(message, chatName);
      await new Promise(r => setTimeout(r, 1500)); // Rate limiting
    } catch (err) {
      LoggerSkill.error(`[WhatsappSkill] Queue processing error: ${err.message}`);
    }

    // Process next recursively
    WhatsappSkill.processQueue();
  },

  /**
   * Connects to an existing Chrome instance via CDP on port 9222.
   * Finds the WhatsApp Web tab and strips the DOM of unnecessary visual clutter to save RAM.
   */
  connect: async () => {
    if (WhatsappSkill.waPage) return true;
    
    const MAX_RETRIES = 3;
    let lastError = null;
    
    for (let retry = 0; retry < MAX_RETRIES; retry++) {
      try {
        LoggerSkill.info("[WhatsappSkill] Connecting to local Chrome via CDP on port 9222...");
        if (retry > 0) {
          LoggerSkill.info(`[WhatsappSkill] Retry ${retry}/${MAX_RETRIES}...`);
          await new Promise(r => setTimeout(r, 3000));
        }
        
        WhatsappSkill.browser = await chromium.connectOverCDP('http://127.0.0.1:9222', { timeout: 25000 });
        
        const contexts = WhatsappSkill.browser.contexts();
        
        for (const context of contexts) {
          for (const page of context.pages()) {
            const url = page.url();
            if (url.includes('web.whatsapp.com')) {
              WhatsappSkill.waPage = page;
              break;
            }
          }
          if (WhatsappSkill.waPage) break;
        }

        if (!WhatsappSkill.waPage) {
          LoggerSkill.warn("[WhatsappSkill] WhatsApp page not found, trying page title...");
          for (const context of contexts) {
            for (const page of context.pages()) {
              const title = await page.title();
              console.log('Found page:', title);
              if (title.includes('WhatsApp')) {
                WhatsappSkill.waPage = page;
                break;
              }
            }
            if (WhatsappSkill.waPage) break;
          }
        }

        if (!WhatsappSkill.waPage) {
          lastError = "WhatsApp Web tab not found";
          await WhatsappSkill.browser.close().catch(() => {});
          WhatsappSkill.browser = null;
          continue;
        }

        LoggerSkill.info("[WhatsappSkill] Connected to WhatsApp Web successfully.");
        await DOMCleanerSkill.cleanWhatsAppDOM(WhatsappSkill.waPage);
        return true;
      } catch (error) {
        lastError = error.message;
        LoggerSkill.warn(`[WhatsappSkill] Connection attempt failed: ${error.message}`);
        if (WhatsappSkill.browser) {
          try { await WhatsappSkill.browser.close(); } catch (e) {}
          WhatsappSkill.browser = null;
        }
      }
    }
    
    LoggerSkill.error(`[WhatsappSkill] Failed to connect after ${MAX_RETRIES} attempts: ${lastError}`);
    return false;
  },

  /**
   * Switches to a specific chat by using the WhatsApp search bar.
   * Temporarily reveals the sidebar, searches, clicks the result, and hides it again.
   */
  switchChat: async (chatName) => {
    if (!WhatsappSkill.waPage) return false;

    try {
      // 1. Temporarily restore the DOM to interact with the hidden search bar
      await DOMCleanerSkill.restoreWhatsAppDOM(WhatsappSkill.waPage);

      // 2. Find the Search Box (usually data-tab="3" or a contenteditable div/input inside the search container)
      const searchInputSelector = 'input[type="text"][data-tab="3"]';
      await WhatsappSkill.waPage.waitForSelector(searchInputSelector, { state: 'visible', timeout: 10000 });
      
      // 3. Clear and Type the chat name (Escape first closes any leftover
      //    search/overlay from a previous failed attempt)
      await WhatsappSkill.waPage.keyboard.press('Escape').catch(() => {});
      const searchInput = WhatsappSkill.waPage.locator(searchInputSelector).first();
      await searchInput.fill(''); // Clear
      await searchInput.fill(chatName);

      // Give WhatsApp 1.5 seconds to filter the contact list via React
      await WhatsappSkill.waPage.waitForTimeout(1500);

      // 4. Click the result whose title EXACTLY matches chatName, falling back
      //    to a prefix match. Uses a real Playwright click (trusted mouse
      //    events): DOM .click() from evaluate stopped triggering WhatsApp's
      //    React handlers, leaving #main closed and every send timing out.
      //    Blind Enter is NOT used either: it opens WhatsApp's top-ranked
      //    result, routing messages to the wrong group ('Actividad BDV' ->
      //    'Actividad bloques BDV 🟨💎').
      if (chatName.includes('"')) {
        LoggerSkill.error(`[WhatsappSkill] Chat name contains quote char, cannot build selector: '${chatName}'`);
        await DOMCleanerSkill.cleanWhatsAppDOM(WhatsappSkill.waPage);
        return false;
      }
      const esc = chatName.trim();
      let resultLoc = WhatsappSkill.waPage.locator(`#side span[title="${esc}"]`);
      let matchMode = 'exact';
      if ((await resultLoc.count()) === 0) {
        resultLoc = WhatsappSkill.waPage.locator(`#side span[title^="${esc}"]`);
        matchMode = 'prefix';
      }
      if ((await resultLoc.count()) === 0) {
        LoggerSkill.warn(`[WhatsappSkill] No search result matches '${chatName}'. Skipping send to avoid posting into the wrong chat.`);
        await WhatsappSkill.waPage.keyboard.press('Escape').catch(() => {});
        await DOMCleanerSkill.cleanWhatsAppDOM(WhatsappSkill.waPage);
        return false;
      }
      await resultLoc.first().click({ timeout: 8000 });

      // Wait for the conversation panel to actually open
      await WhatsappSkill.waPage.waitForTimeout(1000);
      const opened = await WhatsappSkill.waPage.evaluate(() => !!document.querySelector('#main'));
      if (!opened) {
        LoggerSkill.warn(`[WhatsappSkill] Click on '${chatName}' did not open the conversation panel. Skipping send.`);
        await DOMCleanerSkill.cleanWhatsAppDOM(WhatsappSkill.waPage);
        return false;
      }

      // 5. Clean the DOM again to save RAM
      await DOMCleanerSkill.cleanWhatsAppDOM(WhatsappSkill.waPage);

      if (matchMode === 'prefix') {
        LoggerSkill.info(`[WhatsappSkill] Switched to chat: ${chatName} (prefix match)`);
      } else {
        LoggerSkill.info(`[WhatsappSkill] Switched to chat: ${chatName}`);
      }
      return true;

    } catch (error) {
      LoggerSkill.error(`[WhatsappSkill] Failed to switch to chat '${chatName}': ${error.message}`);
      
      // Ensure the DOM is clean even if we failed
      await DOMCleanerSkill.cleanWhatsAppDOM(WhatsappSkill.waPage).catch(() => {});

      return false;
    }
  },

  /**
   * Sends a text message to the currently open chat.
   * If a chatName is provided, it switches to that chat first.
   */
  sendMessage: async (message, chatName = null) => {
    if (!WhatsappSkill.waPage) {
      const connected = await WhatsappSkill.connect();
      if (!connected) return false;
    }

    try {
      if (chatName) {
        const switched = await WhatsappSkill.switchChat(chatName);
        if (!switched) return false;
      }

      // Restore DOM just in case the input box was hidden by a global style
      await DOMCleanerSkill.restoreWhatsAppDOM(WhatsappSkill.waPage);

      // The message input box in WhatsApp Web usually has data-tab="10" or "11"
      // It's the contenteditable div inside the footer
      const messageInputSelector = 'footer div[contenteditable="true"]';
      
      await WhatsappSkill.waPage.waitForSelector(messageInputSelector, { state: 'visible', timeout: 15000 });
      const messageInput = WhatsappSkill.waPage.locator(messageInputSelector).first();

      // Atomic fill to prevent React re-renders breaking our typing
      await messageInput.fill(message);
      
      // Press Enter to send
      await messageInput.focus();
      await WhatsappSkill.waPage.keyboard.press('Enter');
      
      LoggerSkill.info(`[WhatsappSkill] Message sent successfully.`);
      
      // Clean up DOM after sending
      await DOMCleanerSkill.cleanWhatsAppDOM(WhatsappSkill.waPage);

      return true;
    } catch (error) {
      LoggerSkill.error(`[WhatsappSkill] Failed to send message: ${error.message}`);
      return false;
    }
  },

  /**
   * Closes the CDP connection (does NOT kill your Chrome browser)
   */
  disconnect: async () => {
    if (WhatsappSkill.browser) {
      await WhatsappSkill.browser.close();
      WhatsappSkill.browser = null;
      WhatsappSkill.waPage = null;
      LoggerSkill.info("[WhatsappSkill] Disconnected from Chrome CDP.");
    }
  }
};

module.exports = WhatsappSkill;