const fs = require('fs');
const path = require('path');

const expDir = path.join(__dirname, 'data', 'expedientes');
const folders = fs.readdirSync(expDir);
let allCycles = [];
let allOrders = [];

for (const f of folders) {
  const p = path.join(expDir, f);
  if (!fs.statSync(p).isDirectory()) continue;
  const files = fs.readdirSync(p);
  for (const file of files) {
    if (file.endsWith('.json')) {
      const data = JSON.parse(fs.readFileSync(path.join(p, file), 'utf8'));
      if (data.cycles && data.cycles.length > 0) {
        allCycles = allCycles.concat(data.cycles);
      }
      if (data.orders) {
          allOrders = allOrders.concat(data.orders);
      }
    }
  }
}

const binanceOrders = allOrders.filter(o => !o.is_bank_receipt);
let validBuys = 0;
let validSells = 0;
let missingUsdt = 0;
let missingPrice = 0;
let totalBuyVol = 0;
let totalSellVol = 0;

for (const o of binanceOrders) {
    if (!o.usdt_amount) missingUsdt++;
    if (!o.unit_price) missingPrice++;
    
    if (o.order_type === 'Comprar' && o.usdt_amount > 0 && o.unit_price > 0) {
        validBuys++;
        totalBuyVol += o.usdt_amount;
    }
    if (o.order_type === 'Vender' && o.usdt_amount > 0 && !o.is_expense && o.unit_price > 0) {
        validSells++;
        totalSellVol += o.usdt_amount;
    }
}

console.log('--- ESTADÍSTICAS DEL MOTOR DE EXTRACCIÓN (NUEVO PARCHE PSM 6) ---');
console.log(`Total Órdenes Binance Detectadas: ${binanceOrders.length}`);
console.log(`Órdenes CIEGAS (Sin USDT): ${missingUsdt}`);
console.log(`Órdenes CIEGAS (Sin Precio): ${missingPrice}`);
console.log(`Compras Válidas (Con monto y precio): ${validBuys} (Volumen: ${totalBuyVol.toFixed(2)} USDT)`);
console.log(`Ventas Válidas (Con monto y precio): ${validSells} (Volumen: ${totalSellVol.toFixed(2)} USDT)`);

const buys = binanceOrders.filter(o => o.order_type === 'Comprar' && o.usdt_amount > 0 && o.unit_price > 0);
const sells = binanceOrders.filter(o => o.order_type === 'Vender' && o.usdt_amount > 0 && !o.is_expense && o.unit_price > 0);
const allP2P = [...buys, ...sells].sort((a,b) => new Date(a.timestamp || 0) - new Date(b.timestamp || 0));

console.log('\n--- RESUMEN CRONOLÓGICO DE ÓRDENES (ÚLTIMAS 15) ---\n');
allP2P.slice(-15).forEach(o => {
   const isSell = o.order_type === 'Vender';
   const typeStr = isSell ? '🔴 VENTA' : '🟢 COMPRA';
   console.log(`[${o.timestamp}] ${typeStr} | ${o.usdt_amount || '???'} USDT @ ${o.unit_price} Bs | Ctr: ${o.counterpart || 'N/A'}`);
});

console.log('\n--- RESUMEN DE RENTABILIDAD Y CICLOS ARMADOS ---\n');

if (allCycles.length === 0) {
    console.log('❌ No se armó ningún ciclo.');
} else {
    let totalProfitUsdt = 0;
    allCycles.forEach((cycle, index) => {
        console.log(`🌀 CICLO #${index + 1} (Status: ${cycle.is_profitable ? '✅ PROFIT' : '🛑 LOSS'})`);
        console.log(`   Venta Foco: ${cycle.sell_usdt} USDT`);
        console.log(`   Volumen Emparejado: ${cycle.matched_usdt} USDT`);
        console.log(`   Ratio de Emparejamiento: ${(cycle.match_ratio * 100).toFixed(2)}% ${cycle.is_partial ? '(Parcial)' : '(Completo)'}`);
        console.log(`   -----------------`);
        console.log(`   Venta (Salida): Precio Efectivo = ${cycle.effective_sell_price} VES`);
        console.log(`   Compra (Entrada): Precio Promedio Efectivo = ${cycle.avg_effective_buy_price} VES`);
        console.log(`   -----------------`);
        console.log(`   💰 Rentabilidad Neta: ${cycle.net_profit_pct > 0 ? '+' : ''}${cycle.net_profit_pct}%`);
        console.log(`   💰 Ganancia (USDT): ${cycle.net_profit_usdt} USDT\n`);
        totalProfitUsdt += cycle.net_profit_usdt;
    });
    console.log(`\n======================================`);
    console.log(`🤑 GANANCIA TOTAL CICLOS: +${totalProfitUsdt.toFixed(2)} USDT`);
    console.log(`======================================\n`);
}
