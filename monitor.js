const fs = require('fs');
const path = require('path');

function getLatestLog() {
    const dateStr = new Date().toISOString().split('T')[0];
    const logFile = path.join(__dirname, 'logs', `app-${dateStr}.log`);
    if (fs.existsSync(logFile)) {
        const lines = fs.readFileSync(logFile, 'utf8').trim().split('\n');
        const recent = lines.filter(l => !l.includes('Duplicate image skipped')).slice(-4);
        return recent.join('\n');
    }
    return 'No hay logs hoy.';
}

const runMonitor = () => {
    console.clear();
    console.log('===================================================');
    console.log(' 📊 MONITOR EN VIVO DEL ROBOT CONTABLE (P2P)');
    console.log('===================================================');
    
    const receiptsDir = path.join(__dirname, 'data', 'receipts');
    let imgCount = 0;
    if (fs.existsSync(receiptsDir)) {
        imgCount = fs.readdirSync(receiptsDir).filter(f => f.endsWith('.png')).length;
    }
    console.log(` 🖼️  Imágenes en la Galería (Fase 1): ${imgCount}`);

    const globalJson = path.join(__dirname, 'data', 'global_expedientes.json');
    if (fs.existsSync(globalJson)) {
        try {
            const data = JSON.parse(fs.readFileSync(globalJson, 'utf8'));
            let totalOrders = 0, binanceBuys = 0, binanceSells = 0, bankReceipts = 0, reconciled = 0, cycles = 0, profit = 0;
            
            for (const s in data) {
                for (const d in data[s]) {
                    const exp = data[s][d];
                    totalOrders += exp.orders ? exp.orders.length : 0;
                    cycles += exp.cycles ? exp.cycles.length : 0;
                    if (exp.orders) {
                        exp.orders.forEach(o => {
                            if (o.is_bank_receipt) bankReceipts++;
                            else if (o.order_type === 'Comprar') { binanceBuys++; if (o.bank_receipt_matched) reconciled++; }
                            else if (o.order_type === 'Vender') { binanceSells++; if (o.bank_receipt_matched) reconciled++; }
                        });
                    }
                    if (exp.cycles) {
                        exp.cycles.forEach(c => profit += (c.net_profit_ves || 0));
                    }
                }
            }
            
            console.log(`\n 🧠 FASE 2: EXTRACCIÓN OCR Y CRUCES`);
            console.log(` ├─ Órdenes extraídas totales: ${totalOrders}`);
            console.log(` ├─ Compras de Binance detectadas: ${binanceBuys}`);
            console.log(` ├─ Ventas de Binance detectadas: ${binanceSells}`);
            console.log(` └─ Recibos Bancarios detectados: ${bankReceipts}`);
            
            console.log(`\n 🔗 FASE 3: RECONCILIACIÓN BANCARIA`);
            console.log(` └─ Cruces Exitosos: ${reconciled} comprobantes inyectados a órdenes`);
            
            console.log(`\n 💰 FASE 4: CONTABILIDAD MULTI-DÍA`);
            console.log(` ├─ Ciclos Matemáticos Armados: ${cycles}`);
            console.log(` └─ Ganancia Neta Calculada (VES): ${profit.toFixed(2)} Bs`);
        } catch(e) {}
    } else {
        console.log('\n ⏳ El OCR todavía no empezó a guardar datos...');
    }

    console.log('\n=== ÚLTIMA ACTIVIDAD DEL BOT ===');
    console.log(getLatestLog());
    console.log('===================================================');
    console.log('Actualizando datos cada 3 segundos... (Ctrl+C para salir)');
};

runMonitor();
setInterval(runMonitor, 3000);
