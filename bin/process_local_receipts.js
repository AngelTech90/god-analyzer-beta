const fs = require('fs');
const path = require('path');
const { execSync } = require('child_process');
const crypto = require('crypto');
const AccountingBot = require('../src/orchestrators/accountingBot');

// Initialize dummy bot just to use its internal addOrder and Cycle logic
const bot = new AccountingBot();
const receiptsDir = path.join(__dirname, '..', 'data/receipts');
const pythonScript = path.join(__dirname, '..', 'src/python/extractor.py');

(async () => {
    console.log("⚙️  Procesando OCR sobre las 91 imágenes locales...");
    const files = fs.readdirSync(receiptsDir).filter(f => f.endsWith('.png'));
    
    // Clear old expedientes
    fs.rmSync(path.join(__dirname, '..', 'data/expedientes'), { recursive: true, force: true });
    fs.mkdirSync(path.join(__dirname, '..', 'data/expedientes/Angel_Molina'), { recursive: true });
    if (fs.existsSync(path.join(__dirname, '..', 'data/global_expedientes.json'))) {
        fs.unlinkSync(path.join(__dirname, '..', 'data/global_expedientes.json'));
    }

    const sender = "Angel Molina";
    let processed = 0;

    for (const file of files) {
        const imgPath = path.join(receiptsDir, file);
        const hash = file.replace('Angel_Molina_', '').replace('.png', '');
        
        console.log(`[${processed + 1}/${files.length}] Extrayendo: ${file}`);
        
        try {
            const result = execSync(`python3 "${pythonScript}" --image "${imgPath}"`, { encoding: 'utf-8', timeout: 30000 });
            const matchJson = result.match(/\{.*\}/s);
            
            if (matchJson) {
                const ocrResult = JSON.parse(matchJson[0]);
                const extractedOrders = ocrResult.orders || [];
                
                if (extractedOrders.length === 0) extractedOrders.push({});
                
                for (let i = 0; i < extractedOrders.length; i++) {
                    const ocr = extractedOrders[i];
                    const order = {
                        msg_index: processed,
                        sub_index: i,
                        order_type: ocr.order_type || null,
                        usdt_amount: ocr.usdt_amount != null ? ocr.usdt_amount : null,
                        unit_price: ocr.unit_price != null ? ocr.unit_price : null,
                        fiat_amount: ocr.fiat_amount != null ? ocr.fiat_amount : null,
                        order_number: ocr.order_number || null,
                        counterpart: ocr.counterpart || null,
                        is_direct: false, // Defaulting for batch processing
                        bank: ocr.payment_method || ocr.bank || null,
                        timestamp: ocr.date ? null : new Date().toISOString().replace(/\.\d{3}Z$/, ''),
                        scan_time: new Date().toISOString().replace(/\.\d{3}Z$/, ''),
                        image_hash: hash,
                        image_path: path.relative(path.join(__dirname, '..'), imgPath),
                        is_bank_receipt: ocr.is_bank_receipt || false,
                        bank_reference: ocr.reference || null
                    };

                    if (ocr.date) {
                        const year = new Date().getFullYear();
                        // Support full YYYY-MM-DD HH:MM:SS from new extractor
                        if (ocr.date.includes('-') && ocr.date.length > 10) {
                             order.timestamp = ocr.date.replace(' ', 'T');
                        } else {
                            const parts = ocr.date.match(/(\d{2})-(\d{2})\s+(\d{2}:\d{2}:\d{2})/);
                            if (parts) order.timestamp = `${year}-${parts[1]}-${parts[2]}T${parts[3]}`;
                        }
                    }

                    // We need to inject this order into the addOrderToExpediente logic
                    // But since we are bypassing the class state, we duplicate the core of addOrder logic
                    const dateStr = order.timestamp ? order.timestamp.substring(0, 10) : new Date().toISOString().substring(0, 10);
                    const expDir = path.join(__dirname, '..', 'data/expedientes/Angel_Molina');
                    const expFile = path.join(expDir, `${dateStr}.json`);
                    
                    let expData = { date: dateStr, member: sender, orders: [], cycles: [], stats: {} };
                    if (fs.existsSync(expFile)) expData = JSON.parse(fs.readFileSync(expFile, 'utf-8'));
                    
                    const uid = `${order.image_hash}_${order.sub_index}`;
                    if (!expData.orders.some(o => `${o.image_hash}_${o.sub_index}` === uid)) {
                        expData.orders.push(order);
                        fs.writeFileSync(expFile, JSON.stringify(expData, null, 2));
                    }
                }
            }
        } catch(e) {
            console.error(`Error procesando ${file}:`, e.message.split('\n')[0]);
        }
        processed++;
    }

    console.log("\n🔄 Corriendo Reconciliación y Ciclos sobre los expedientes generados...");
    
    // Now load accountingBot properly to run its internal functions
    const botCode = fs.readFileSync(path.join(__dirname, '..', 'src/orchestrators/accountingBot.js'), 'utf8');
    // We hackily extract the pure JS logic to run it locally on the JSONs we just built
    eval(botCode.replace(/module\.exports.*/g, '').replace(/class AccountingBot[\s\S]*/, ''));

    const expFiles = fs.readdirSync(path.join(__dirname, '..', 'data/expedientes/Angel_Molina')).filter(f => f.endsWith('.json'));
    
    let totalProfits = 0;
    let totalCycles = 0;

    for (const file of expFiles) {
        const dateStr = file.replace('.json', '');
        console.log(`\nReconciliando fecha: ${dateStr}`);
        
        let exp = loadExpediente(sender, dateStr);
        reconcileBankReceipts(exp);
        saveExpediente(sender, dateStr, exp);
        
        runCycleApproximation(sender, dateStr);
        computeOperatingStats(sender, dateStr);
        
        exp = loadExpediente(sender, dateStr);
        totalCycles += exp.cycles.length;
        exp.cycles.forEach(c => totalProfits += c.net_profit_ves || 0);
    }
    
    console.log(`\n✅ Proceso completado. Ciclos armados: ${totalCycles}. Ganancia Total: ${totalProfits.toFixed(2)} VES.`);
    
    console.log("\n📊 Generando Excel...");
    const { exportExpedienteToExcel } = require('../src/skills/excelExporter');
    // Generar el excel del último día con data
    if (expFiles.length > 0) {
        const lastDate = expFiles[expFiles.length - 1].replace('.json', '');
        exportExpedienteToExcel(sender, lastDate).then(p => {
            console.log('📂 Excel generado en:', p);
        }).catch(console.error);
    }

})();
