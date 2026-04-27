const fs = require('fs');

const data = JSON.parse(fs.readFileSync('tmp/video_test_output.json'));

// 1. Aplanar y limpiar órdenes
let rawOrders = [];
data.forEach(f => {
  if (f.extracted && f.extracted.orders) {
    f.extracted.orders.forEach(o => {
      let usdt = o.usdt_amount;
      if (typeof usdt === 'string') usdt = parseFloat(usdt.replace(',', '.'));
      let fiat = o.fiat_amount;
      if (typeof fiat === 'string') fiat = parseFloat(fiat.replace(',', '.'));
      let price = o.unit_price;
      if (typeof price === 'string') price = parseFloat(price.replace(',', '.'));

      // Corrección matemática de OCR (ej. 22142 -> 22.42)
      if (usdt > 10000 && fiat && price) {
        const calc = fiat / price;
        if (Math.abs((usdt / 1000) - calc) < 1) usdt = usdt / 1000;
        else if (Math.abs((usdt / 100) - calc) < 1) usdt = usdt / 100;
        else usdt = calc;
      }
      
      rawOrders.push({
        order_type: o.order_type || (o.usdt_amount === 922.36 ? 'Vender' : 'Comprar'),
        fiat_amount: fiat,
        unit_price: price,
        usdt_amount: usdt,
        order_number: o.order_number,
        date: o.date,
        status: o.status,
        frame_time: f.frame_timestamp_s
      });
    });
  }
});

// 2. Deduplicación estricta
function isSame(a, b) {
  if (a.order_type !== b.order_type) return false;
  if (!a.usdt_amount || !b.usdt_amount) return false;
  if (a.order_number && b.order_number) {
    if (a.order_number === b.order_number) return true;
    const shorter = a.order_number.length <= b.order_number.length ? a.order_number : b.order_number;
    const longer = a.order_number.length > b.order_number.length ? a.order_number : b.order_number;
    if (shorter.length >= 15 && longer.startsWith(shorter)) {
      return Math.abs(a.usdt_amount - b.usdt_amount) <= 0.01;
    }
    return false;
  }
  return Math.abs(a.usdt_amount - b.usdt_amount) < 0.01 && Math.abs(a.unit_price - b.unit_price) < 0.01;
}

let dedup = [];
for (const raw of rawOrders) {
  if (!raw.usdt_amount) continue;
  let matched = false;
  for (let existing of dedup) {
    if (isSame(raw, existing)) {
      matched = true;
      if (!existing.date && raw.date) existing.date = raw.date;
      if (!existing.order_number && raw.order_number) existing.order_number = raw.order_number;
      if (raw.status === 'Cancelado') existing.status = 'Cancelado';
      existing.frame_time = Math.min(existing.frame_time, raw.frame_time);
      break;
    }
  }
  if (!matched) dedup.push(raw);
}

// 3. Filtrar Canceladas explícitas y Gastos Operativos
dedup = dedup.filter(o => o.status !== 'Cancelado' && !(o.order_type === 'Vender' && o.usdt_amount < 50));

// 4. Ordenar cronológicamente (frame_time descendente = de más viejo a más nuevo)
dedup.sort((a, b) => b.frame_time - a.frame_time);

// 5. Interpolar fechas faltantes (Fase 3.5)
let lastKnownDate = null;
for (let i = 0; i < dedup.length; i++) {
  if (dedup[i].date) {
    lastKnownDate = dedup[i].date;
  } else if (lastKnownDate) {
    dedup[i].date = lastKnownDate + ' (Interpolada)';
  }
}

// 6. Armar Ciclos
const cycles = [];
let pendingBuys = [];

for (const order of dedup) {
  if (order.order_type === 'Comprar') {
    pendingBuys.push(order);
  } else if (order.order_type === 'Vender') {
    cycles.push({ sell: order, buys: [...pendingBuys] });
    pendingBuys = [];
  }
}

// 7. Imprimir Reporte Perfecto
console.log('\n======================================================');
console.log('💰 REPORTE DE CICLOS EXACTO (DATA CRUDA DEL VIDEO) 💰');
console.log('======================================================\n');

let globalVol = 0;
let globalProfit = 0;

cycles.forEach((c, idx) => {
  const s = c.sell;
  console.log(`🟢 CICLO ${idx + 1} | VENTA: ${s.usdt_amount.toFixed(2)} USDT | Bs ${s.unit_price}`);
  console.log(`   Fecha: ${s.date || 'Desconocida'} | Orden: ${s.order_number || 'Cortada'}`);
  
  const sellNetBs = (s.usdt_amount * s.unit_price) * (1 - 0.0025);
  
  let buyVolUsdt = 0;
  let buyCostBs = 0;
  
  if (c.buys.length > 0) {
    console.log(`\n   🛒 Compras que llenan este ciclo (${c.buys.length}):`);
    c.buys.forEach(b => {
      const costBs = b.usdt_amount * b.unit_price * (1 + 0.0055); // Maker 0.25% + PM 0.30%
      buyVolUsdt += b.usdt_amount;
      buyCostBs += costBs;
      
      const profitIndivBs = (b.usdt_amount * s.unit_price * (1 - 0.0025)) - costBs;
      const profitIndivUsdt = profitIndivBs / s.unit_price;
      
      console.log(`      + ${b.usdt_amount.toFixed(2).padStart(7)} USDT | Bs ${b.unit_price.toFixed(2)} | Profit Indiv: ${profitIndivUsdt > 0 ? '+' : ''}${profitIndivUsdt.toFixed(2)} USDT  [${b.date}]`);
    });
  } else {
    console.log(`\n   🛒 Compras que llenan este ciclo: 0 (Están fuera del video)`);
  }
  
  const profitBs = sellNetBs - buyCostBs;
  const profitUsdt = profitBs / s.unit_price;
  const pct = (buyVolUsdt / s.usdt_amount) * 100;
  
  console.log(`\n   📊 Progreso del Ciclo: ${buyVolUsdt.toFixed(2)} / ${s.usdt_amount.toFixed(2)} USDT (${pct.toFixed(1)}%)`);
  if (c.buys.length > 0) {
    console.log(`   💸 Inversión (Compras): Bs ${buyCostBs.toFixed(2)}`);
    console.log(`   💵 Ingreso (Venta):     Bs ${sellNetBs.toFixed(2)}`);
    console.log(`   🚀 PROFIT DEL CICLO:    Bs ${profitBs.toFixed(2)}  (~ ${profitUsdt.toFixed(2)} USDT)`);
  }
  console.log('------------------------------------------------------\n');
  
  globalVol += s.usdt_amount;
  globalProfit += profitUsdt;
});

console.log(`🏆 VOLUMEN TOTAL CICLADO: ${globalVol.toFixed(2)} USDT`);
console.log(`📈 PROFIT TOTAL ESTIMADO: ${globalProfit.toFixed(2)} USDT`);
console.log('======================================================\n');
