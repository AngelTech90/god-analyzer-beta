const { chromium } = require('playwright');
const ExpedienteSender = require('../src/skills/expedienteSender');

async function test() {
  console.log('🔗 Connecting to CDP 9223...');
  const browser = await chromium.connectOverCDP('http://localhost:9223', { timeout: 10000 });

  let page = null;
  for (const ctx of browser.contexts()) {
    for (const p of ctx.pages()) {
      if ((await p.title()).includes('WhatsApp')) { page = p; break; }
    }
    if (page) break;
  }
  if (!page) { console.error('❌ No WhatsApp tab found'); process.exit(1); }
  console.log('✅ WhatsApp tab found.');

  // Build bot mock using the EXACT same selectors as WhatsappSkill (production code)
  const bot = {
    page,
    targetChat: null,

    async ensureCleanUI() {
      try {
        const closeBtn = await page.$('button[aria-label="Cerrar"]');
        if (closeBtn) await closeBtn.click({ force: true }).catch(() => {});
        await page.keyboard.press('Escape');
        await page.waitForTimeout(500);
      } catch (e) { /* ignore */ }
    },

    async navigateToGroup() {
      console.log(`📍 Navigating to: "${this.targetChat}"`);
      // Same selector as WhatsappSkill.switchChat() line 91
      const searchInputSelector = 'input[type="text"][data-tab="3"]';
      await page.waitForSelector(searchInputSelector, { state: 'visible', timeout: 10000 });
      const searchInput = page.locator(searchInputSelector).first();
      await searchInput.fill('');
      await searchInput.fill(this.targetChat);
      await page.waitForTimeout(1500);
      // Same as WhatsappSkill line 103-104
      await searchInput.focus();
      await page.keyboard.press('Enter');
      await page.waitForTimeout(2000);
      console.log('   ✅ Chat opened.');
    },
  };

  const plan = ExpedienteSender.buildSendPlan('T_');
  console.log('📋 Send plan:', JSON.stringify(plan, null, 2));

  if (!plan) {
    console.error('❌ No expediente found for T_');
    process.exit(1);
  }

  const result = await ExpedienteSender.send(bot, 'T_');
  console.log(result ? '✅ SENT SUCCESSFULLY' : '❌ SEND FAILED');

  await browser.close();
}

test().catch(e => { console.error('❌', e.message); process.exit(1); });
