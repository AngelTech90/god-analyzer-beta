const fs = require('fs');

const data = JSON.parse(fs.readFileSync('tmp/video_test_output.json'));
const COMMISSION_RATE = 0.0025; // 0.25% binance maker fee
const PAGO_MOVIL_FEE = 0.003; // 0.30%
const TOTAL_BUY_FEE_PM = COMMISSION_RATE + PAGO_MOVIL_FEE; // 0.55%

function parseSpanishNumber(val) {
    if (!val) return null;
    if (typeof val === 'number') return val;
    return parseFloat(val.replace(/\./g, '').replace(',', '.'));
}

function isSameRealOrder(a, b) {
   if (!a.order_type || !b.order_type || a.order_type !== b.order_type) return false;
   if (!a.usdt_amount || !b.usdt_amount) return false;

   // Definitive identity by order_number prefix
   if (a.order_number && b.order_number) {
     if (a.order_number === b.order_number) return true;
     const shorter = a.order_number.length <= b.order_number.length ? a.order_number : b.order_number;
     const longer  = a.order_number.length >  b.order_number.length ? a.order_number : b.order_number;
     if (shorter.length >= 15 && longer.startsWith(shorter)) {
       return Math.abs(a.usdt_amount - b.usdt_amount) <= 0.01;
     }
     return false;
   }

   // Fallback for missing order numbers
   if (Math.abs(a.usdt_amount - b.usdt_amount) > 0.01) return false;
   if (a.unit_price && b.unit_price) {
     const priceDiff = Math.abs(a.unit_price - b.unit_price) / a.unit_price;
     if (priceDiff > 0.01) return false;
   }
   return true;
}

// 1. Extract ALL raw orders from frames
let rawOrders = [];
data.forEach(f => {
  if (f.extracted && f.extracted.orders) {
    f.extracted.orders.forEach(o => {
      // Basic math corrections (like the 22142 decimal bug)
      let usdt = parseSpanishNumber(o.usdt_amount);
      if (usdt && usdt > 100000 && o.fiat_amount && o.unit_price) {
        // Fix missing decimal point
        const expected = o.fiat_amount / o.unit_price;
        if (Math.abs(usdt/1000 - expected) < 1) usdt = usdt / 1000;
        else if (Math.abs(usdt/100 - expected) < 1) usdt = usdt / 100;
        else usdt = null; // invalid
      }
      
      rawOrders.push({
        ...o,
        usdt_amount: usdt,
        frame_time: f.frame_timestamp_s,
      });
    });
  }
});

// 2. Deduplicate using isSameRealOrder (merge fields)
let deduplicated = [];
for (const raw of rawOrders) {
    if (!raw.usdt_amount || raw.usdt_amount > 100000) continue;
    if (!raw.order_type) raw.order_type = 'Comprar'; // Fallback
    
    let matched = false;
    for (const existing of deduplicated) {
        if (isSameRealOrder(raw, existing)) {
            matched = true;
            // Merge missing data (like date, order_number, status)
            if (!existing.date && raw.date) existing.date = raw.date;
            if (!existing.order_number && raw.order_number) existing.order_number = raw.order_number;
            if (raw.status === 'Cancelado') existing.status = 'Cancelado';
            // Keep the smallest frame_time (closest to top = newest in video)
            existing.frame_time = Math.min(existing.frame_time, raw.frame_time);
            break;
        }
    }
    if (!matched) {
        deduplicated.push(raw);
    }
}

// Filter Cancelados
const allOrders = deduplicated.filter(o => o.status !== 'Cancelado');

// Ordenar cronológicamente (reverso al tiempo del frame)
allOrders.sort((a, b) => b.frame_time - a.frame_time);

const cycles = [];
let pendingBuys = [];

for (const order of allOrders) {
  const isExpense = order.order_type === 'Vender' && order.usdt_amount < 50;
  
  if (order.order_type === 'Comprar') {
    pendingBuys.push(order);
  } else if (order.order_type === 'Vender' && !isExpense) {
    cycles.push({
      sell: order,
      buys: [...pendingBuys]
    });
    pendingBuys = []; 
  }
}

console.log('=== REPORTE FINANCIERO DE CICLOS ===\n');
let grandTotalProfit = 0;
let grandTotalVol = 0;

cycles.forEach((cycle, i) => {
  const s = cycle.sell;
  console.log(`\n🔹 CICLO ${i + 1}: Venta de ${s.usdt_amount} USDT a Bs ${s.unit_price} (Orden: ${s.order_number || 'N/A'} | Fecha: ${s.date || 'Interpolada'})`);
  
  const sellRevenueBs = s.usdt_amount * s.unit_price;
  const netSellBs = sellRevenueBs * (1 - COMMISSION_RATE);
  
  let cycleBuyVolumeUsdt = 0;
  let cycleBuyCostBs = 0;
  
  console.log(`  Compras asociadas (${cycle.buys.length}):`);
  cycle.buys.forEach(b => {
    const rawCostBs = b.usdt_amount * b.unit_price;
    const totalCostBs = rawCostBs * (1 + TOTAL_BUY_FEE_PM);
    cycleBuyVolumeUsdt += b.usdt_amount;
    cycleBuyCostBs += totalCostBs;
    console.log(`    + ${b.usdt_amount.toFixed(2)} USDT a Bs ${b.unit_price}`);
  });
  
  const profitBs = netSellBs - cycleBuyCostBs;
  const profitUsdt = profitBs / s.unit_price;
  const completedPct = (cycleBuyVolumeUsdt / s.usdt_amount) * 100;
  
  console.log(`  📊 Progreso: ${cycleBuyVolumeUsdt.toFixed(2)} / ${s.usdt_amount} USDT (${completedPct.toFixed(1)}%)`);
  console.log(`  💰 Ingreso Neto Venta: Bs ${netSellBs.toFixed(2)}`);
  console.log(`  💸 Costo Total Compras: Bs ${cycleBuyCostBs.toFixed(2)}`);
  console.log(`  📈 PROFIT DEL CICLO: Bs ${profitBs.toFixed(2)} (Aprox ${profitUsdt.toFixed(2)} USDT)\n`);
  
  grandTotalProfit += profitUsdt;
  grandTotalVol += s.usdt_amount;
});

console.log('====================================');
console.log(`🚀 VOLUMEN TOTAL CICLADO: ${grandTotalVol.toFixed(2)} USDT`);
console.log(`💵 PROFIT ESTIMADO TOTAL: ${grandTotalProfit.toFixed(2)} USDT`);
console.log('====================================');
