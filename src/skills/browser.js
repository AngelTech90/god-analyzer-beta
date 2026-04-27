const { chromium } = require('playwright');
const LoggerSkill = require('./logger');

const USER_AGENTS = [
  // Windows Chrome
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36',
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/121.0.0.0 Safari/537.36',
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
  // Mac Chrome
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36',
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/121.0.0.0 Safari/537.36',
  // Windows Firefox
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:123.0) Gecko/20100101 Firefox/123.0',
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:122.0) Gecko/20100101 Firefox/122.0',
  // Mac Firefox
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10.15; rv:123.0) Gecko/20100101 Firefox/123.0',
  // Windows Edge
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36 Edg/122.0.0.0',
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/121.0.0.0 Safari/537.36 Edg/121.0.0.0',
  // Mac Safari
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.3 Safari/605.1.15',
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.2 Safari/605.1.15'
];

const RESOLUTIONS = [
  { width: 1920, height: 1080 }, // Desktop Standard
  { width: 1366, height: 768 },  // Laptops genéricas
  { width: 1440, height: 900 },  // MacBook Air 13"
  { width: 1536, height: 864 },  // Laptops Windows Modernas
  { width: 2560, height: 1440 }  // iMacs / Monitores 2K
];

const BrowserSkill = {
  /**
   * Connects to the user's existing Chrome profile via CDP instead of launching a new headless one.
   * This bypasses Binance cookie banners, captchas, and massively saves RAM by sharing contexts.
   */
  launch: async () => {
    try {
      const browser = await chromium.connectOverCDP('http://localhost:9222', { timeout: 30000 });
      const context = browser.contexts()[0];
      const page = await context.newPage();

      // Intercept and abort unnecessary requests to save RAM and speed up loads
      await page.route('**/*', (route) => {
        const type = route.request().resourceType();
        // Block images and media to keep the tab extremely light. Stylesheets and fonts allowed.
        if (['image', 'media'].includes(type)) { 
          route.abort();
        } else {
          route.continue();
        }
      });

      return { browser, page };
    } catch (error) {
      LoggerSkill.error(`[BrowserSkill] Failed to connect via CDP: ${error.message}`);
      throw error;
    }
  },

  /**
   * Launches a fresh headless Chromium instance for heavy, read-only parallel scraping.
   */
  launchHeadless: async (proxyUrl = null) => {
    try {
      const launchOptions = {
        headless: true,
        args: [
          '--no-sandbox',
          '--disable-setuid-sandbox',
          '--disable-dev-shm-usage',
          '--disable-accelerated-2d-canvas',
          '--no-first-run',
          '--no-zygote',
          '--disable-gpu'
        ]
      };

      if (proxyUrl) {
        LoggerSkill.info(`[BrowserSkill] Inyectando servidor SOCKS5 Proxy: ${proxyUrl}`);
        launchOptions.proxy = { server: proxyUrl };
      }

      const browser = await chromium.launch(launchOptions);

      const randomUA = USER_AGENTS[Math.floor(Math.random() * USER_AGENTS.length)];
      const randomRes = RESOLUTIONS[Math.floor(Math.random() * RESOLUTIONS.length)];

      LoggerSkill.info(`[BrowserSkill] Evadiendo huella digital -> UA: ${randomUA.split(' ')[0]}... Res: ${randomRes.width}x${randomRes.height}`);

      const context = await browser.newContext({
        userAgent: randomUA,
        viewport: randomRes,
        deviceScaleFactor: 1,
        hasTouch: false,
        locale: 'en-US',
      });

      await context.addInitScript(() => {
        Object.defineProperty(navigator, 'webdriver', { get: () => undefined });
        window.chrome = { runtime: {} };
      });

      const page = await context.newPage();

      await page.route('**/*', (route) => {
        if (['image', 'media'].includes(route.request().resourceType())) {
          route.abort();
        } else {
          route.continue();
        }
      });

      return { browser, page };
    } catch (error) {
      LoggerSkill.error(`[BrowserSkill] Failed to launch headless browser: ${error.message}`);
      throw error;
    }
  },

  /**
   * Closes the browser CDP connection and the specific page (tab) that was opened.
   * Does NOT kill the user's actual Chrome process.
   */
  close: async (browser, page = null) => {
    try {
      if (page) {
        await page.close().catch(() => {});
      }
      if (browser) {
        await browser.close().catch(() => {});
      }
    } catch (error) {
      LoggerSkill.error(`[BrowserSkill] Error closing browser connection: ${error.message}`);
    }
  }
};

module.exports = BrowserSkill;