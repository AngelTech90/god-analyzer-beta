# 🛠️ Troubleshooting & Patch Log - God Analyzer (Accounting Bot)

Este documento registra los errores críticos (breaking points), bugs estructurales de WhatsApp Web y fallos de lógica contable que fuimos resolviendo durante el desarrollo del motor de extracción, junto con sus respectivas soluciones.

## 🔴 1. Bug: `ReferenceError: COMMANDS_FILE is not defined`
* **Síntoma:** El bot crasheaba en silencio al intentar iniciar el `pollForNewMessages` y nunca logueaba que estaba listo para recibir el comando `/cargarOperativas`.
* **Causa:** Al inyectar el parche para que el comando fuera persistente (y no se repitiera en bucle al reiniciar el bot), el script de inyección buscó la variable `HASH_FILE` en lugar de `HASHES_FILE`, fallando la inyección de la constante `COMMANDS_FILE`.
* **Solución:** Se agregó explícitamente `const COMMANDS_FILE = path.join(PROJECT_ROOT, 'data/processed_commands.json');` en la cabecera de `accountingBot.js`.

## 🔴 2. Bug: `SyntaxError: Unexpected identifier 'handleExportCommand'`
* **Síntoma:** NodeJS abortaba la ejecución del bot arrojando un error de sintaxis justo antes de procesar el Excel.
* **Causa:** Un parche de consola (sed) en Linux borró accidentalmente una llave de cierre `}` de la función anterior (`scanGalleryImages()`). Al estar la función abierta, el motor de JS creía que la siguiente declaración de función era una variable ilegal.
* **Solución:** Se reconstruyó el conteo de llaves mediante un script de Node que contó la cantidad de `{` y `}` del archivo para inyectar el cierre exacto antes de `handleExportCommand()`.

## 🔴 3. Bug Arquitectónico: El "Virtual DOM" de WhatsApp Web y los Álbumes Ocultos
* **Síntoma:** De 114 imágenes enviadas al chat, el bot solo lograba extraer 14 o 27.
* **Causa:** WhatsApp Web "virtualiza" la lista de mensajes. Las imágenes muy viejas se borran de la memoria RAM del navegador. Además, si se envían muchas fotos juntas, WhatsApp las agrupa en "Álbumes" (ej. `+17 fotos`), ocultándolas completamente del código fuente de la página.
* **Solución (El Modo Galería):** Se reprogramó el extractor para que no lea el chat, sino que haga click en la primera foto visible, abriendo el Visor de Pantalla Completa (Lightbox) y apretando la tecla "Siguiente" inyectada por DOM para recorrer las fotos en Alta Definición directamente desde el visor, salteándose el problema de los álbumes.

## 🔴 4. Bug: Bucle Infinito en la Galería (Duplicate Hash Loop)
* **Síntoma:** El bot se quedaba scrolleando o abriendo y cerrando las mismas 6 imágenes sin parar.
* **Causa:** En WhatsApp, cuando el visor de galería llega al final de un álbum aislado, el botón "Siguiente" sigue existiendo pero con el atributo `aria-disabled="true"`. Al no detectar este atributo, el bot seguía haciendo click. Además, intentar usar "la fecha del mensaje" como parte del Hash único (`14/4/2026 a las 3:37 p.m.`) generaba duplicados, porque si el bot volvía a leer la foto mañana, WhatsApp cambiaba el texto a `Ayer a las 3:37 p.m.`, rompiendo el ID.
* **Solución:** 
  1. Se agregó la lectura estricta de `aria-disabled="true"` en el botón "Siguiente".
  2. Se volvió al **Hash MD5 Puro** de los píxeles de la imagen en HD. Al leer solo la versión Full HD dentro de la galería, el hash es criptográficamente inmutable y no importa cuándo se subió la foto, jamás se duplica.

## 🔴 5. Bug de Lógica Contable: Cronología de Ciclos Invertida
* **Síntoma:** El bot extraía perfectamente 80 compras y 5 ventas, pero daba "0 ciclos armados" o ganancias negativas brutales de -14.000 VES.
* **Causa:** El motor contable estaba programado como si el usuario comprara USDT primero y luego lo vendiera (`b.timestamp < sell.timestamp`). En la operativa P2P de comerciante real, es al revés: el ciclo *inicia* vendiendo USDT para obtener Bolívares, y luego *se cierra* comprando USDT más barato (`b.timestamp >= sell.timestamp`).
* **Solución:** Se invirtió la regla cronológica. Y luego, para soportar **Ciclos Multi-Día**, directamente se aflojó el umbral del 60% al 1% y se implementó una cola "First In, First Out" (FIFO) donde el bot agrupa la venta abierta con las compras sueltas sin importar de qué día sean, agrupando el reporte bajo la fecha de "Carga de Datos" (`scan_time`).

## 🔴 6. Bug: Bot "Sordo" a Comandos en Vivo
* **Síntoma:** El comando `/cargarOperativas` se enviaba al chat y el bot no generaba el Excel.
* **Causa:** El script de lectura (`page.$`) buscaba *un* solo mensaje en lugar del arreglo completo de mensajes (`page.$$`). Esto hacía que el loop se rompiera instantáneamente en `Undefined`.
* **Solución:** Se corrigió el selector de Playwright al array plural `$$`, y se blindó la lectura del texto usando `evaluate(node => node.innerText)` (para atrapar el texto crudo sin importar si WhatsApp lo envuelve en clases dinámicas de React). Además, para que no mande Excels en bucle, se agregó memoria persistente (`processed_commands.json`) para ignorar IDs de mensajes de comandos ya ejecutados.
