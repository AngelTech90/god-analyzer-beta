const { chromium } = require('playwright');
const fs = require('fs');

async function snap() {
  console.log('🔗 Conectando al CDP 9223...');
  const browser = await chromium.connectOverCDP('http://localhost:9224');
  const context = browser.contexts()[0];
  
  let waPage = null;
  for (const p of context.pages()) {
    if ((await p.title()).includes('WhatsApp')) waPage = p;
  }
  if (!waPage) waPage = context.pages()[0];

  console.log('⏳ Esperando 10 segundos a que la pantalla en blanco pase y cargue WhatsApp...');
  await waPage.waitForTimeout(10000); // 10 segundos clavados

  const title = await waPage.title();
  console.log(`📸 Tomando screenshot... Título actual: "${title}"`);
  
  await waPage.screenshot({ path: 'tmp/whatsapp_headless_debug.png', fullPage: true });
  console.log('✅ Captura guardada en tmp/whatsapp_headless_debug.png');
  
  await browser.close();
}

snap().catch(console.error);
