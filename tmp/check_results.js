const fs = require('fs');
const data = JSON.parse(fs.readFileSync('tmp/video_test_output.json'));

let totalFramesWithData = data.length;
const buys = new Map();
const sells = new Map();
let godExtractorCount = 0;
let nullDateCount = 0;
let totalOcrTime = 0;

data.forEach(f => {
  if (f.extracted) {
    if (f.extracted.extraction_time_s) totalOcrTime += f.extracted.extraction_time_s;
  }
  
  if (f.extracted && f.extracted.orders) {
    if (f.extracted.type === 'unknown') godExtractorCount++;
    
    f.extracted.orders.forEach(o => {
      const id = o.order_number ? o.order_number.substring(0, 15) : 'null_' + (o.usdt_amount || o.fiat_amount);
      
      if (o.date === null) nullDateCount++;
      
      if (o.order_type === 'Vender') {
        if (!sells.has(id)) sells.set(id, o);
        else if (o.status === 'Cancelado') {
            const existing = sells.get(id);
            existing.status = 'Cancelado';
            sells.set(id, existing);
        }
      } else {
        // Asumimos Comprar para el resto (incluso nulos)
        if (!buys.has(id)) buys.set(id, o);
        else if (o.status === 'Cancelado') {
            const existing = buys.get(id);
            existing.status = 'Cancelado';
            buys.set(id, existing);
        }
      }
    });
  }
});

let buySum = 0;
buys.forEach(o => { if (o.usdt_amount && o.usdt_amount < 100000 && o.status !== 'Cancelado') buySum += o.usdt_amount; });

let sellSum = 0;
let sellRealCount = 0;
sells.forEach(o => { 
    if (o.usdt_amount && o.usdt_amount < 100000 && o.status !== 'Cancelado') {
        sellSum += o.usdt_amount; 
        sellRealCount++;
    }
});

console.log('--- RESUMEN DE EXTRACCION FFMPEG ---');
console.log(`Frames con data útil OCR: ${totalFramesWithData}`);
console.log(`Frames rescatados por God Extractor: ${godExtractorCount}`);
console.log(`Órdenes con Date = null (listas para FASE 3.5 interpolación): ${nullDateCount}`);
console.log(`⏱️  Tiempo total procesando OCR: ${totalOcrTime.toFixed(2)}s (Promedio: ${(totalOcrTime / totalFramesWithData || 0).toFixed(2)}s por frame)`);

console.log('\n🔵 COMPRAS:');
console.log(`Total únicas: ${buys.size}`);
console.log(`Volumen USDT: ${buySum.toFixed(2)}`);

console.log('\n🔴 VENTAS (Ciclos):');
console.log(`Total únicas: ${sellRealCount} válidas (excluyendo Canceladas)`);
console.log(`Volumen USDT: ${sellSum.toFixed(2)}`);
console.log('Detalle Ventas:');
sells.forEach(o => {
    const isCancelled = o.status === 'Cancelado';
    console.log(`  - ${isCancelled ? '❌ [CANCELADA] ' : '✅ '}${o.usdt_amount || '???'} USDT | Orden: ${o.order_number || 'Cortada'} | Fecha: ${o.date || 'Interpolada'}`);
});
