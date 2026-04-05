const { chromium } = require('playwright');
const LoggerSkill = require('./logger');
const DOMCleanerSkill = require('./domCleaner');

const WhatsappSkill = {
  browser: null,
  waPage: null,
  messageQueue: [],
  isProcessingQueue: false,

  enqueueMessage: (message, chatName = null) => {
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
    try {
      if (WhatsappSkill.waPage) return true;

      LoggerSkill.info("[WhatsappSkill] Connecting to local Chrome via CDP on port 9222...");
      WhatsappSkill.browser = await chromium.connectOverCDP('http://localhost:9222', { timeout: 15000 });
      
      const contexts = WhatsappSkill.browser.contexts();
      
      for (const context of contexts) {
        for (const page of context.pages()) {
          const title = await page.title();
          if (title.includes('WhatsApp')) {
            WhatsappSkill.waPage = page;
            break;
          }
        }
        if (WhatsappSkill.waPage) break;
      }

      if (!WhatsappSkill.waPage) {
        LoggerSkill.error("[WhatsappSkill] WhatsApp Web tab not found in the connected Chrome instance.");
        return false;
      }

      LoggerSkill.info("[WhatsappSkill] Connected to WhatsApp Web successfully.");
      
      // Clean up the DOM using the standalone skill
      await DOMCleanerSkill.cleanWhatsAppDOM(WhatsappSkill.waPage);
      
      return true;
    } catch (error) {
      LoggerSkill.error(`[WhatsappSkill] Failed to connect: ${error.message}`);
      return false;
    }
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
      
      // 3. Clear and Type the chat name
      const searchInput = WhatsappSkill.waPage.locator(searchInputSelector).first();
      await searchInput.fill(''); // Clear
      await searchInput.fill(chatName);
      
      // Give WhatsApp 1.5 seconds to filter the contact list via React
      await WhatsappSkill.waPage.waitForTimeout(1500);

      // 4. Press Enter to open the first result (which should be the chat we typed)
      await searchInput.focus();
      await WhatsappSkill.waPage.keyboard.press('Enter');
      
      // Wait for the chat to load (the header title should change)
      await WhatsappSkill.waPage.waitForTimeout(1000);

      // 5. Clean the DOM again to save RAM
      await DOMCleanerSkill.cleanWhatsAppDOM(WhatsappSkill.waPage);

      LoggerSkill.info(`[WhatsappSkill] Switched to chat: ${chatName}`);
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
      
      await WhatsappSkill.waPage.waitForSelector(messageInputSelector, { state: 'visible', timeout: 5000 });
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