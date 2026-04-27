const { chromium } = require('playwright');
const path = require('path');
const fs = require('fs');

const PROJECT_ROOT = path.resolve(__dirname, '..');
const SETTINGS_PATH = path.join(PROJECT_ROOT, 'config/settings.json');

function loadSettings() {
  try {
    return JSON.parse(fs.readFileSync(SETTINGS_PATH, 'utf-8'));
  } catch {
    return { accounting_chat_name: 'Registros de ordenes y ciclos' };
  }
}

async function run() {
  console.log('🚀 Iniciando test de WhatsApp vía CDP (Modo Headless Playwright)');
  
  const settings = loadSettings();
  const targetGroup = settings.whatsapp_chat_name || "Tú"; // Usamos "Tú" para no spawnear en grupos reales por defecto en el test

  console.log(`🔗 Intentando conectar al puerto CDP 9223...`);
  let browser;
  try {
    // Usamos connectOverCDP tal cual lo hace accountingBot.js
    browser = await chromium.connectOverCDP('http://localhost:9224', {
      timeout: 10000,
    });
    console.log('✅ Conectado exitosamente a la sesión de Chrome en el puerto 9223.');
  } catch (err) {
    console.error(`❌ Error al conectar al CDP 9223: ${err.message}`);
    console.log('💡 TIP: Asegurate de que run_accounting.sh (o tu instancia de Chrome) esté corriendo con --remote-debugging-port=9223');
    process.exit(1);
  }

  // Buscar la pestaña de WhatsApp
  let page = null;
  for (const context of browser.contexts()) {
    for (const p of context.pages()) {
      const title = await p.title();
      if (title.includes('WhatsApp')) {
        page = p;
        break;
      }
    }
    if (page) break;
  }

  if (!page) {
    console.error('❌ No se encontró ninguna pestaña de WhatsApp abierta en esa sesión de Chrome.');
    process.exit(1);
  }

  console.log('✅ Pestaña de WhatsApp detectada.');

  try {
    console.log(`🔎 Buscando el chat: "${targetGroup}"...`);

    // 1. Verificar si ya estamos en el chat correcto (como hace navigateToGroup en accountingBot)
    const headerSpan = await page.$('header span[title]');
    let currentTitle = '';
    if (headerSpan) {
      currentTitle = await headerSpan.getAttribute('title');
    }

    if (currentTitle !== targetGroup) {
      // 2. Si no estamos, usamos la barra de búsqueda
      // El selector puede variar, probamos con el clásico y uno moderno
      const searchSelector = 'div[contenteditable="true"][data-tab="3"], div[title="Cuadro de texto para ingresar la búsqueda"]';
      await page.waitForSelector(searchSelector, { timeout: 15000 });
      const searchInput = page.locator(searchSelector).first();
      
      await searchInput.click();
      await searchInput.fill('');
      await searchInput.fill(targetGroup);
      
      // Esperar un segundo a que WhatsApp filtre los resultados
      await page.waitForTimeout(1500);
      
      // Hacer click en el primer resultado que coincida con el nombre
      const chatItem = page.locator(`span[title="${targetGroup}"]`).first();
      await chatItem.click();
      console.log('✅ Chat seleccionado.');
    } else {
      console.log(`✅ Ya estamos posicionados en el chat: ${targetGroup}`);
    }

    // 3. Escribir el mensaje en el input del footer
    console.log('📝 Escribiendo mensaje de prueba...');
    
    // El input del mensaje normalmente está en el footer y tiene data-tab="10" o contenteditable="true"
    // Buscamos el contenedor principal de chat primero (main) y luego su input
    const messageBoxSelector = 'footer div[contenteditable="true"][data-tab="10"], footer div[contenteditable="true"][data-tab="1"]';
    await page.waitForSelector(messageBoxSelector, { timeout: 10000 });
    const messageBox = page.locator(messageBoxSelector).first();
    
    await messageBox.click();
    
    const timestamp = new Date().toLocaleString('es-AR');
    const testMessage = `🤖 *TEST BOT (CDP Headless)*\nPrueba de envío automático exitosa.\nHora: ${timestamp}`;
    
    await messageBox.fill(testMessage);
    
    // 4. Enviar (Presionar Enter)
    console.log('🚀 Enviando mensaje...');
    await page.keyboard.press('Enter');
    
    console.log('✅ Mensaje enviado exitosamente.');
    
    // Desconectarse limpiamente
    console.log('👋 Desconectando sesión CDP...');
    await browser.disconnect();
    
  } catch (error) {
    console.error(`❌ Falló la interacción con WhatsApp: ${error.message}`);
  }
}

run().catch(console.error);