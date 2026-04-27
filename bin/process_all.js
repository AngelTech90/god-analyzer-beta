const fs = require('fs');
const path = require('path');
const { execSync } = require('child_process');

const receiptsDir = path.join(__dirname, '..', 'data/receipts');
const pythonScript = path.join(__dirname, '..', 'src/python/extractor.py');
const sender = "Angel Molina";

// Limpieza absoluta para garantizar datos reales frescos
fs.rmSync(path.join(__dirname, '..', 'data/expedientes'), { recursive: true, force: true });
fs.mkdirSync(path.join(__dirname, '..', 'data/expedientes/Angel_Molina'), { recursive: true });
if (fs.existsSync(path.join(__dirname, '..', 'data/global_expedientes.json'))) {
    fs.unlinkSync(path.join(__dirname, '..', 'data/global_expedientes.json'));
}

const files = fs.readdirSync(receiptsDir).filter(f => f.endsWith('.png'));
console.log(`\n🚀 Iniciando OCR Extractor en ${files.length} imágenes HD...`);

let processed = 0;
const allOrders = [];

for (const file of files) {
    const imgPath = path.join(receiptsDir, file);
    const hash = file.replace('Angel_Molina_', '').replace('.png', '');
    
    if (processed % 15 === 0) console.log(`   [${processed}/${files.length}] Procesando lote...`);
    
    try {
        const result = execSync(`python3 "${pythonScript}" --image "${imgPath}"`, { encoding: 'utf-8', stdio: ['pipe', 'pipe', 'ignore'] });
        const matchJson = result.match(/\{.*\}/s);
        
        if (matchJson) {
            const ocrResult = JSON.parse(matchJson[0]);
            const extractedOrders = ocrResult.orders || [];
            
            for (let i = 0; i < extractedOrders.length; i++) {
                const ocr = extractedOrders[i];
                
                let ts = new Date().toISOString().replace(/\.\d{3}Z$/, '');
                if (ocr.date) {
                    const year = new Date().getFullYear();
                    if (ocr.date.includes('-') && ocr.date.length > 10) {
                         ts = ocr.date.replace(' ', 'T');
                    } else {
                        const parts = ocr.date.match(/(\d{2})-(\d{2})\s+(\d{2}:\d{2}:\d{2})/);
                        if (parts) ts = `${year}-${parts[1]}-${parts[2]}T${parts[3]}`;
                    }
                }

                const order = {
                    msg_index: processed,
                    sub_index: i,
                    order_type: ocr.order_type || null,
                    usdt_amount: ocr.usdt_amount != null ? ocr.usdt_amount : null,
                    unit_price: ocr.unit_price != null ? ocr.unit_price : null,
                    fiat_amount: ocr.fiat_amount != null ? ocr.fiat_amount : null,
                    order_number: ocr.order_number || null,
                    counterpart: ocr.counterpart || null,
                    is_direct: false, 
                    bank: ocr.payment_method || ocr.bank || null,
                    timestamp: ts,
                    scan_time: new Date().toISOString().replace(/\.\d{3}Z$/, ''),
                    image_hash: hash,
                    image_path: path.relative(path.join(__dirname, '..'), imgPath),
                    is_bank_receipt: ocr.is_bank_receipt || false,
                    bank_reference: ocr.reference || null
                };
                
                // Si la orden no es total basura, la guardamos
                if (order.order_type || order.is_bank_receipt) {
                    allOrders.push(order);
                }
            }
        }
    } catch(e) {}
    processed++;
}

console.log(`\n✅ OCR Finalizado. Se extrajeron ${allOrders.length} órdenes/recibos puros.`);
console.log("   Distribuyendo en expedientes por fecha...");

const expDataByDate = {};
for (const o of allOrders) {
    const dStr = o.timestamp.substring(0, 10);
    if (!expDataByDate[dStr]) expDataByDate[dStr] = { date: dStr, member: sender, orders: [], cycles: [], stats: {} };
    expDataByDate[dStr].orders.push(o);
}

for (const dStr in expDataByDate) {
    expDataByDate[dStr].orders.sort((a,b) => a.timestamp.localeCompare(b.timestamp));
    fs.writeFileSync(path.join(__dirname, '..', `data/expedientes/Angel_Molina/${dStr}.json`), JSON.stringify(expDataByDate[dStr], null, 2));
}

// Inyectamos la lógica matemática del bot contable
const botCode = fs.readFileSync(path.join(__dirname, '..', 'src/orchestrators/accountingBot.js'), 'utf8');
eval(botCode.replace(/module\.exports.*/g, '').replace(/class AccountingBot[\s\S]*/, ''));

const expFiles = Object.keys(expDataByDate).sort();
let totalProfits = 0;
let totalCycles = 0;
let validDate = null;

console.log("\n🧠 Ejecutando Reconciliación V2 y Motor de Ciclos P2P...");

for (const dateStr of expFiles) {
    let exp = loadExpediente(sender, dateStr);
    
    // 1. Cruzar recibos bancarios con Binance
    reconcileBankReceipts(exp);
    saveExpediente(sender, dateStr, exp);
    
    // 2. Armar ciclos matemáticos (Venta -> Compras)
    runCycleApproximation(sender, dateStr);
    
    // 3. Calcular tiempos operativos y volumen
    computeOperatingStats(sender, dateStr);
    
    exp = loadExpediente(sender, dateStr);
    if (exp.cycles.length > 0) {
        validDate = dateStr;
        totalCycles += exp.cycles.length;
        exp.cycles.forEach(c => totalProfits += (c.net_profit_ves || 0));
        console.log(`   -> [${dateStr}] Ciclos armados: ${exp.cycles.length} | Ganancia: ${exp.cycles.reduce((s,c)=>s+(c.net_profit_ves||0),0).toFixed(2)} VES`);
    } else if (!validDate && exp.orders.length > 0) {
        validDate = dateStr;
    }
}

console.log(`\n=============================================`);
console.log(`📈 RESULTADO FINAL:`);
console.log(`   Total de Ciclos Cerrados: ${totalCycles}`);
console.log(`   Ganancia Neta Total: ${totalProfits.toFixed(2)} VES`);
console.log(`=============================================`);

const { exportExpedienteToExcel } = require('../src/skills/excelExporter');

if (validDate) {
    console.log(`\n🎨 Dibujando Excel con gráficas para la fecha de mayor actividad (${validDate})...`);
    exportExpedienteToExcel(sender, validDate).then(p => {
        console.log('📂 EXCEL REAL GENERADO EN:', p);
    }).catch(console.error);
} else {
    console.log("No se encontraron órdenes para generar un Excel.");
}
