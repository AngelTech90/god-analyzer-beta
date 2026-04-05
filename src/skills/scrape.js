const LoggerSkill = require("./logger");
const ScrapeSkill = {
  /**
   * Extracts all ad rows from the current table in the page.
   * Runs inside the browser context using page.evaluate() for speed.
   */
  extractPage: async (page) => {
    try {
      // Small timeout to allow React components to fully render before trying to scrape
      // In Playwright, elements might not be strictly "visible" if styles are modified
      await page.waitForSelector('tbody tr', { state: 'attached', timeout: 5000 }).catch(() => {});
      await page.waitForTimeout(1500);
      
      const { ads, success } = await page.evaluate(() => {
        const rows = Array.from(document.querySelectorAll('tbody tr'));
        
        if (rows.length === 0) {
          return { ads: [], success: false, reason: 'no_ads' };
        }

        const parsedAds = [];

        rows.forEach(tr => {
          try {
            // Field 1: Merchant Name (looks for anchor with merchantName or text length)
            const nameEl = tr.querySelector('a[class*="merchantName"], a[href*="advertiserNo="], a[href*="/en/ads/user"]');
            const merchant_name = nameEl ? nameEl.textContent.trim() : null;

            // Field 12: Direct Ad / Merchant ID
            let advertiser_no = null;
            if (nameEl && nameEl.href) {
              const adMatch = nameEl.href.match(/advertiserNo=([a-zA-Z0-9]+)/);
              if (adMatch) advertiser_no = adMatch[1];
            }

            // Field 13: Merchant Type (Plata, Oro, Bloque)
            // Determined by parsing SVG badges next to the name
            let merchant_type = 'Plata';
            const svgs = Array.from(tr.querySelectorAll('svg'));
            const svgHtml = svgs.map(s => s.outerHTML.toLowerCase()).join(' ');
            if (svgHtml.includes('block') || svgHtml.includes('diamond') || svgHtml.includes('super')) {
              merchant_type = 'Bloque';
            } else if (svgHtml.includes('verified') || svgHtml.includes('gold') || svgHtml.includes('pro')) {
              merchant_type = 'Oro';
            }

            // If we can't find a merchant name, this might not be an ad row or DOM changed
            if (!merchant_name) return;

            // Fields 2 & 3: Orders and Completion %
            // Find spans containing "orders" or "%"
            let orders = 0;
            let completion_pct = 0.0;
            
            const spans = Array.from(tr.querySelectorAll('span'));
            const ordersSpan = spans.find(s => s.textContent.toLowerCase().includes('orders'));
            if (ordersSpan) {
              const match = ordersSpan.textContent.match(/\d+/);
              if (match) orders = parseInt(match[0], 10);
            }
            
            const compSpan = spans.find(s => s.textContent.includes('%'));
            if (compSpan) {
              const match = compSpan.textContent.match(/[\d.]+/);
              if (match) completion_pct = parseFloat(match[0]);
            }

            // Field 4: Price in VES
            // Often inside div with text-primaryText, headline5, or clearly formatted numbers
            const priceEl = tr.querySelector('div.headline5, div[class*="text-primaryText"], div[class*="price"]');
            let price_ves = 0.0;
            if (priceEl) {
              const match = priceEl.textContent.match(/[\d,.]+/);
              if (match) price_ves = parseFloat(match[0].replace(/,/g, ''));
            }

            if (price_ves === 0) return; // invalid row

            // Fields 5, 6, 7: Available USDT, Min Limit, Max Limit
            let available_usdt = 0.0;
            let min_limit_ves = 0.0;
            let max_limit_ves = 0.0;
            
            // Available is usually the row containing "USDT" but NOT "Price"
            const divs = Array.from(tr.querySelectorAll('div'));
            const availDiv = divs.find(d => d.textContent.includes('USDT') && !d.textContent.includes('Price'));
            if (availDiv) {
              const match = availDiv.textContent.match(/[\d,.]+/);
              if (match) available_usdt = parseFloat(match[0].replace(/,/g, ''));
            }
            
            // Limits are usually containing 'VES' and a hyphen '-'
            const limitDiv = divs.find(d => d.textContent.includes('VES') && d.textContent.includes('-'));
            if (limitDiv) {
              const parts = limitDiv.textContent.split('-');
              if (parts.length >= 2) {
                const minMatch = parts[0].match(/[\d,.]+/);
                const maxMatch = parts[1].match(/[\d,.]+/);
                if (minMatch) min_limit_ves = parseFloat(minMatch[0].replace(/,/g, ''));
                if (maxMatch) max_limit_ves = parseFloat(maxMatch[0].replace(/,/g, ''));
              }
            }

            // Field 8: Payment Methods
            // Class containing PaymentMethodItem or look for background color tags
            const pmElements = Array.from(tr.querySelectorAll('div[class*="PaymentMethodItem"], div[class*="bg-"]'));
            // Filter out empty or obviously wrong ones (e.g., green dot)
            const payment_methods = pmElements
              .map(el => el.textContent.trim())
              .filter(t => t.length > 2 && t.length < 30); // reasonable string lengths

            // Field 9: Requires Verification
            // Sometimes text says "Requires Verification" or "Verify"
            const requires_verification = spans.some(s => s.textContent.toLowerCase().includes('verification'));

            // Field 10: Is Online (green dot)
            const is_online = !!tr.querySelector('div[class*="bg-success"], div[style*="background-color: rgb(14, 203, 129)"]');

            // Field 11: Payment Time Mins (e.g. "15 min", "45 min")
            let pay_time_mins = 15; // default fallback
            const timeMatch = tr.innerText.match(/(\d+)\s*(min|Minute(s)?)/i);
            if (timeMatch) {
              pay_time_mins = parseInt(timeMatch[1], 10);
            }

            parsedAds.push({
              merchant_name,
              orders,
              completion_pct,
              price_ves,
              available_usdt,
              min_limit_ves,
              max_limit_ves,
              payment_methods: [...new Set(payment_methods)], // dedupe
              requires_verification,
              is_online,
              pay_time_mins,
              advertiser_no,
              merchant_type
            });
          } catch (rowErr) {
            // Suppress individual row parsing errors, let map continue to next row
          }
        });

        return { 
          ads: parsedAds, 
          success: parsedAds.length > 0, 
          reason: parsedAds.length === 0 ? 'parse_failed_or_empty' : null 
        };
      });

      return { ads, success };
    } catch (error) {
      LoggerSkill.error('[ScrapeSkill] Failed to extract page:', error.message);
      return { ads: [], success: false, reason: error.message };
    }
  }
};

module.exports = ScrapeSkill;