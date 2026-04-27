const fs = require('fs');
const path = require('path');
const { execSync } = require('child_process');

const receiptsDir = path.join(__dirname, '..', 'data/receipts');
const pythonScript = path.join(__dirname, '..', 'src/python/extractor.py');

const files = fs.readdirSync(receiptsDir).filter(f => f.endsWith('.png'));
console.log(`\n🔍 Re-procesando las ${files.length} imágenes locales con el nuevo cerebro bancario...`);

let bankReceiptsCount = 0;
let binanceCount = 0;
let unknownCount = 0;
let processed = 0;

for (const file of files) {
    const imgPath = path.join(receiptsDir, file);
    try {
        const result = execSync(`python3 "${pythonScript}" --image "${imgPath}"`, { encoding: 'utf-8', stdio: ['pipe', 'pipe', 'ignore'] });
        const matchJson = result.match(/\{.*\}/s);
        if (matchJson) {
            const ocrResult = JSON.parse(matchJson[0]);
            if (ocrResult.type === 'bank_receipt') {
                bankReceiptsCount++;
            } else if (ocrResult.type === 'list' || ocrResult.type === 'detail') {
                // Verify if it actually has Binance data
                const hasData = ocrResult.orders.some(o => o.order_type || o.usdt_amount);
                if (hasData) binanceCount++;
                else unknownCount++;
            } else {
                unknownCount++;
            }
        }
    } catch(e) {}
    processed++;
    if (processed % 20 === 0) console.log(`   ⏳ ${processed}/${files.length} imágenes analizadas...`);
}

console.log("\n=== NUEVOS RESULTADOS DE CLASIFICACIÓN OCR ===");
console.log(`🏦 Recibos de Banco Perfectamente Detectados: ${bankReceiptsCount}`);
console.log(`🟢 Órdenes de Binance Válidas: ${binanceCount}`);
console.log(`❓ Basura / Imágenes Raras ignoradas: ${unknownCount}`);
