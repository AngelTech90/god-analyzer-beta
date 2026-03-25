const { chromium } = require('playwright');

const BrowserSkill = {
  /**
   * Launches a new browser and returns the browser instance and a configured page.
   * Includes anti-detection and resource blocking to save RAM.
   */
  launch: async ({ headless = true } = {}) => {
    try {
      const browser = await chromium.launch({
        headless,
        args: [
          '--no-sandbox',
          '--disable-setuid-sandbox',
          '--disable-dev-shm-usage',
          '--disable-accelerated-2d-canvas',
          '--no-first-run',
          '--no-zygote',
          '--disable-gpu'
        ]
      });

      // Realistic User-Agent to avoid detection
      const context = await browser.newContext({
        userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/121.0.0.0 Safari/537.36',
        viewport: { width: 1920, height: 1080 },
        deviceScaleFactor: 1,
        hasTouch: false,
        locale: 'en-US',
      });

      // Add stealth scripts
      await context.addInitScript(() => {
        Object.defineProperty(navigator, 'webdriver', { get: () => undefined });
        window.chrome = { runtime: {} };
      });

      const page = await context.newPage();

      // Intercept and abort unnecessary requests to save RAM and speed up loads
      await page.route('**/*', (route) => {
        const type = route.request().resourceType();
        // console.log("Route request:", type);
        if (['image', 'media'].includes(type)) { // Let stylesheets and fonts load just in case
          route.abort();
        } else {
          route.continue();
        }
      });

      return { browser, page };
    } catch (error) {
      console.error('[BrowserSkill] Failed to launch browser:', error.message);
      throw error;
    }
  },

  /**
   * Recycles a browser (closes it and launches a new one) to prevent memory leaks
   */
  recycle: async (browser, options = { headless: true }) => {
    console.log('[BrowserSkill] Recycling browser instance...');
    if (browser) {
      await BrowserSkill.close(browser);
    }
    return await BrowserSkill.launch(options);
  },

  /**
   * Closes the browser gracefully
   */
  close: async (browser) => {
    try {
      if (browser) {
        await browser.close();
      }
    } catch (error) {
      console.error('[BrowserSkill] Error closing browser:', error.message);
    }
  }
};

module.exports = BrowserSkill;