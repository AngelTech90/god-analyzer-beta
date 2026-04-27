const fs = require('fs');
const path = require('path');
const { execSync } = require('child_process');

const receiptsDir = path.join(__dirname, '..', 'data/receipts');
const pythonScript = path.join(__dirname, '..', 'src/python/extractor.py');

// Limpiar expedientes viejos
fs.rmSync(path.join(__dirname, '..', 'data/expedientes'), { recursive: true, force: true });
fs.mkdirSync(path.join(__dirname, '..', 'data/expedientes/Angel_Molina'), { recursive: true });

const files = fs.readdirSync(receiptsDir).filter(f => f.endsWith('.png'));
console.log(`\n🚀 Iniciando Extracción OCR Local (Bypass de WhatsApp) sobre ${files.length} imágenes...`);

const allOrders = [];
let processed = 0;

for (const file of files) {
    const imgPath = path.join(receiptsDir, file);
    const hash = file.replace('Angel_Molina_', '').replace('.png', '');
    
    try {
        // Ejecutar OCR de Python
        const result = execSync(`python3 "${pythonScript}" --image "${imgPath}"`, { encoding: 'utf-8', stdio: ['pipe', 'pipe', 'ignore'] });
        const matchJson = result.match(/\{.*\}/s);
        
        if (matchJson) {
            const ocrResult = JSON.parse(matchJson[0]);
            const extractedOrders = ocrResult.orders || [];
            
            for (let i = 0; i < extractedOrders.length; i++) {
                const ocr = extractedOrders[i];
                
                // Filtro de basura: si no tiene tipo de orden y no es recibo de banco, se ignora
                if (!ocr.order_type && !ocr.is_bank_receipt) continue;
                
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

                allOrders.push({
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
                    image_path: imgPath,
                    is_bank_receipt: ocr.is_bank_receipt || false,
                    bank_reference: ocr.reference || null,
                    source_account: ocr.source_account || null,
                    source_phone: ocr.source_phone || null,
                    source_cedula: ocr.source_cedula || null,
                    bank_transaction_id: ocr.bank_transaction_id || null
                });
            }
        }
    } catch(e) {
        // Ignorar errores de imágenes corruptas
    }
    
    processed++;
    if (processed % 15 === 0) console.log(`   ⏳ Procesadas ${processed}/${files.length}...`);
}

console.log(`\n✅ Extracción Finalizada. Se encontraron ${allOrders.length} registros válidos (Órdenes + Recibos).`);

// Agrupar y guardar en Expedientes JSON
const expDataByDate = {};
let binanceCount = 0;
let bankCount = 0;

for (const o of allOrders) {
    if (o.is_bank_receipt) bankCount++; else binanceCount++;
    
    const dStr = o.timestamp.substring(0, 10);
    if (!expDataByDate[dStr]) expDataByDate[dStr] = { date: dStr, member: 'Angel Molina', orders: [], cycles: [], stats: {} };
    expDataByDate[dStr].orders.push(o);
}

console.log(`   -> Órdenes Binance: ${binanceCount}`);
console.log(`   -> Recibos Bancarios: ${bankCount}`);

for (const dStr in expDataByDate) {
    expDataByDate[dStr].orders.sort((a,b) => a.timestamp.localeCompare(b.timestamp));
    fs.writeFileSync(path.join(__dirname, '..', `data/expedientes/Angel_Molina/${dStr}.json`), JSON.stringify(expDataByDate[dStr], null, 2));
}

console.log("\n📁 Archivos JSON generados en data/expedientes/Angel_Molina/ con la data en bruto.");
