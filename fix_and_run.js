const fs = require('fs');
const path = require('path');
const { execSync } = require('child_process');

const PROJECT_ROOT = __dirname;
const PYTHON_SCRIPT = path.join(PROJECT_ROOT, 'src', 'python', 'extractor.py');

const receiptsDir = path.join(PROJECT_ROOT, 'data', 'receipts');
const files = fs.readdirSync(receiptsDir).filter(f => f.endsWith('.png'));
const filesWithStats = files.map(f => ({
    name: f,
    time: fs.statSync(path.join(receiptsDir, f)).mtime.getTime()
})).sort((a,b) => a.time - b.time);

const pendingImages = filesWithStats.map((fw, i) => {
    const f = fw.name;
    const hash = f.split('_').pop().replace('.png', '');
    const sender = f.replace(`_${hash}.png`, '');
    return {
        imgPath: path.join(receiptsDir, f),
        hash: hash,
        msg_index: i,
        sender: sender || 'Tú'
    };
});

const globalOrders = [];

for (const item of pendingImages) {
    let ocrResult = { orders: [] };
    try {
        const result = execSync(`python3 "${PYTHON_SCRIPT}" --image "${item.imgPath}"`, { encoding: 'utf-8', stdio: ['pipe', 'pipe', 'ignore'] });
        const matchJson = result.match(/\{.*\}/s);
        if (matchJson) ocrResult = JSON.parse(matchJson[0]);
    } catch (pyErr) {}

    const extractedOrders = ocrResult.orders || [];
    if (extractedOrders.length === 0) extractedOrders.push({});
    extractedOrders.reverse();

    for (let j = 0; j < extractedOrders.length; j++) {
        const ocr = extractedOrders[j];
        if (!ocr.order_type && !ocr.is_bank_receipt) {
            if (ocr.usdt_amount || ocr.fiat_amount || ocr.unit_price) ocr.order_type = 'Comprar';
            else continue;
        }

        let hasRealTime = false;
        let parsedDate = null;
        let parsedTime = null;

        if (ocr.date) {
            const fullMatch = ocr.date.match(/(\d{2})[\/\-](\d{2}) (\d{2}):(\d{2}):(\d{2})/);
            if (fullMatch) {
                hasRealTime = true;
                parsedDate = `2026-${fullMatch[1]}-${fullMatch[2]}`;
                parsedTime = `${fullMatch[3]}:${fullMatch[4]}:${fullMatch[5]}`;
            } else if (ocr.time) {
                hasRealTime = true;
                const dateMatch = ocr.date.match(/(\d{2})[\/\-](\d{2})[\/\-](\d{4})/);
                if (dateMatch) parsedDate = `${dateMatch[3]}-${dateMatch[2]}-${dateMatch[1]}`;
                else {
                    const dateMatch2 = ocr.date.match(/(\d{4})[\/\-](\d{2})[\/\-](\d{2})/);
                    if (dateMatch2) parsedDate = `${dateMatch2[1]}-${dateMatch2[2]}-${dateMatch2[3]}`;
                }
                parsedTime = ocr.time.length === 5 ? ocr.time + ':00' : ocr.time;
            }
        }

        globalOrders.push({
            order_type: ocr.order_type || null,
            usdt_amount: ocr.usdt_amount || null,
            unit_price: ocr.unit_price || null,
            fiat_amount: ocr.fiat_amount || null,
            counterpart: ocr.counterpart || null,
            is_bank_receipt: ocr.is_bank_receipt || false,
            _hasRealTime: hasRealTime,
            _tempTimestamp: hasRealTime && parsedDate && parsedTime ? `${parsedDate}T${parsedTime}` : null
        });
    }
}

let lastKnownTs = new Date().getTime(); 
for (const o of globalOrders) {
    if (o._hasRealTime && o._tempTimestamp) {
        lastKnownTs = new Date(o._tempTimestamp).getTime();
        break;
    }
}

for (let i = 0; i < globalOrders.length; i++) {
    if (globalOrders[i]._hasRealTime && globalOrders[i]._tempTimestamp) {
        lastKnownTs = new Date(globalOrders[i]._tempTimestamp).getTime();
        globalOrders[i].timestamp = globalOrders[i]._tempTimestamp;
    } else {
        let nextKnownTs = null;
        let distance = 0;
        for (let k = i + 1; k < globalOrders.length; k++) {
            if (globalOrders[k]._hasRealTime && globalOrders[k]._tempTimestamp) {
                nextKnownTs = new Date(globalOrders[k]._tempTimestamp).getTime();
                distance = k - i;
                break;
            }
        }
        if (nextKnownTs && nextKnownTs >= lastKnownTs) {
            const diff = nextKnownTs - lastKnownTs;
            const step = diff / (distance + 1);
            lastKnownTs = lastKnownTs + step;
        } else {
            lastKnownTs += 60000;
        }
        const d = new Date(lastKnownTs);
        const iso = new Date(d.getTime() - (d.getTimezoneOffset() * 60000)).toISOString();
        globalOrders[i].timestamp = iso.substring(0, 19);
    }
}

const buys = globalOrders.filter(o => o.order_type === 'Comprar');
const sells = globalOrders.filter(o => o.order_type === 'Vender');
const allP2P = [...buys, ...sells].sort((a,b) => new Date(a.timestamp) - new Date(b.timestamp));

console.log('--- RESUMEN CRONOLÓGICO DE ÓRDENES ---');
allP2P.forEach(o => {
   const isSell = o.order_type === 'Vender';
   const typeStr = isSell ? '🔴 VENTA' : '🟢 COMPRA';
   console.log(`[${o.timestamp}] ${typeStr} | ${o.usdt_amount || '???'} USDT | OCR_Time: ${o._tempTimestamp || 'N/A'}`);
});

