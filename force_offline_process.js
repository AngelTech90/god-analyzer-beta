const fs = require('fs');
const path = require('path');
const { execSync } = require('child_process');

const receiptsDir = path.join(__dirname, 'data/receipts');
const pythonScript = path.join(__dirname, 'src/python/extractor.py');

fs.rmSync(path.join(__dirname, 'data/expedientes'), { recursive: true, force: true });
fs.mkdirSync(path.join(__dirname, 'data/expedientes/Angel_Molina'), { recursive: true });

const files = fs.readdirSync(receiptsDir).filter(f => f.endsWith('.png'));
console.log(`🚀 Iniciando motor de OCR sobre ${files.length} imágenes...`);

const allOrders = [];
let processed = 0;

for (const file of files) {
    const imgPath = path.join(receiptsDir, file);
    const hash = file.split('_').pop().replace('.png', '');
    const senderRaw = file.split('_').slice(0, -1).join('_');
    const sender = senderRaw === 'T' || senderRaw === 'Angel_Molina' ? 'Angel Molina' : senderRaw.replace(/_/g, ' ');

    if (processed % 15 === 0) console.log(`   ⏳ Procesadas ${processed}/${files.length}...`);
    
    try {
        const result = execSync(`python3 "${pythonScript}" --image "${imgPath}"`, { encoding: 'utf-8', stdio: ['pipe', 'pipe', 'ignore'] });
        const matchJson = result.match(/\{.*\}/s);
        
        if (matchJson) {
            const ocrResult = JSON.parse(matchJson[0]);
            const extractedOrders = ocrResult.orders || [];
            
            for (let i = 0; i < extractedOrders.length; i++) {
                const ocr = extractedOrders[i];
                if (!ocr.order_type && !ocr.is_bank_receipt) {
                    if (ocr.usdt_amount || ocr.fiat_amount || ocr.unit_price) ocr.order_type = 'Comprar';
                    else continue;
                }
                
                let ts = new Date().toISOString().replace(/\.\d{3}Z$/, '');
                if (ocr.date) {
                    const year = new Date().getFullYear();
                    if (ocr.date.includes('-') && ocr.date.length > 10) ts = ocr.date.replace(' ', 'T');
                    else {
                        const parts = ocr.date.match(/(\d{2})[\/\-](\d{2})[\/\-](\d{4})/);
                        if (parts) ts = `${parts[3]}-${parts[2]}-${parts[1]}T${ocr.time || '12:00:00'}`;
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
                    is_expense: (ocr.order_type === 'Vender' && ocr.usdt_amount > 0 && ocr.usdt_amount < 50),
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
                    bank_transaction_id: ocr.bank_transaction_id || null,
                    is_pago_movil: ocr.is_pago_movil || false,
                    sender: sender
                });
            }
        }
    } catch(e) {}
    processed++;
}

console.log(`\n✅ OCR Finalizado. Se extrajeron ${allOrders.length} registros válidos.`);

const todayStr = new Date().toISOString().substring(0, 10);
const expDataBySender = {};

for (const o of allOrders) {
    if (!expDataBySender[o.sender]) expDataBySender[o.sender] = { date: todayStr, member: o.sender, orders: [], cycles: [], stats: {} };
    expDataBySender[o.sender].orders.push(o);
}

const botCode = fs.readFileSync('./src/orchestrators/accountingBot.js', 'utf8');
eval(botCode.replace(/module\.exports.*/g, '').replace(/class AccountingBot[\s\S]*/, ''));

for (const s in expDataBySender) {
    expDataBySender[s].orders.sort((a,b) => a.timestamp.localeCompare(b.timestamp));
    const safeSender = s.replace(/[^a-zA-Z0-9]/g, '_');
    fs.mkdirSync(`data/expedientes/${safeSender}`, { recursive: true });
    fs.writeFileSync(`data/expedientes/${safeSender}/${todayStr}.json`, JSON.stringify(expDataBySender[s], null, 2));

    try {
        let exp = loadExpediente(s, todayStr);
        reconcileBankReceipts(exp);
        saveExpediente(s, todayStr, exp);
        runCycleApproximation(s, todayStr);
        computeOperatingStats(s, todayStr);

        exp = loadExpediente(s, todayStr);
        console.log(`\n=============================================`);
        console.log(`👤 REPORTE FINANCIERO: ${s}`);
        console.log(`   Órdenes Binance: ${exp.orders.filter(o => !o.is_bank_receipt).length}`);
        console.log(`   Recibos Banco Reconciliados: ${exp.orders.filter(o => !o.is_bank_receipt && o.bank_receipt_matched).length}`);
        console.log(`   Total de Ciclos Cerrados: ${exp.cycles.length}`);
        console.log(`   Ganancia Neta Total: ${exp.cycles.reduce((sum,c)=>sum+(c.net_profit_ves||0),0).toFixed(2)} VES`);
    } catch(e) {}
}

const { exportExpedienteToExcel } = require('./src/skills/excelExporter');
for (const s in expDataBySender) {
    exportExpedienteToExcel(s, todayStr).then(p => {
        if(p) console.log(`📂 EXCEL GENERADO: ${p}`);
    }).catch(()=>{});
}
