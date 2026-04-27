const { chromium } = require('playwright');
const fs = require('fs');

(async () => {
  try {
    console.log('Conectando a Chrome en puerto 9223...');
    const browser = await chromium.connectOverCDP('http://localhost:9223');
    const contexts = browser.contexts();
    let waPage = null;

    for (const ctx of contexts) {
      for (const page of ctx.pages()) {
        const url = page.url();
        if (url.includes('web.whatsapp.com')) {
          waPage = page;
          break;
        }
      }
    }

    if (!waPage) {
      console.log('No se encontró una pestaña de WhatsApp Web abierta.');
      process.exit(1);
    }

    console.log('Pestaña de WhatsApp encontrada. Buscando imagen visible en la galería...');

    const result = await waPage.evaluate(async () => {
      const imgs = Array.from(document.querySelectorAll('img[src^="blob:"]'));
      if (imgs.length === 0) return { error: 'No se encontraron imágenes blob en el DOM.' };

      const activeImg = imgs.find(img => {
          const box = img.getBoundingClientRect();
          return box.width > 50 && box.height > 50 && box.left >= -100 && box.left < window.innerWidth;
      });

      if (!activeImg) return { error: 'Se encontraron blobs, pero ninguno está en el viewport (visible).' };

      try {
        const res = await fetch(activeImg.src);
        const blob = await res.blob();
        const b64 = await new Promise(resolve => {
          const reader = new FileReader();
          reader.onloadend = () => resolve(reader.result.split(',')[1]);
          reader.readAsDataURL(blob);
        });
        return { success: true, src: activeImg.src, b64: b64 };
      } catch (e) {
        return { error: 'Fallo al hacer fetch al blob: ' + e.message };
      }
    });

    if (result.error) {
      console.log('ERROR:', result.error);
    } else if (result.success) {
      console.log('¡Imagen extraída con éxito! SRC:', result.src);
      fs.writeFileSync('test_output.png', Buffer.from(result.b64, 'base64'));
      console.log('Guardada como test_output.png');
    }

    // No cerramos el navegador porque es el del usuario, solo nos desconectamos
    await browser.close();
  } catch (err) {
    console.error('Excepción:', err);
  }
})();
