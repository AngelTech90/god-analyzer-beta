const fs = require('fs');
const path = require('path');
const { exportExpedienteToExcel } = require('./src/skills/excelExporter');

// Emulamos las partes del bot que hacen la reconciliación y armado de ciclos 
// para los expedientes que lograron guardarse en la corrida anterior
const botCode = fs.readFileSync('./src/orchestrators/accountingBot.js', 'utf8');
const pureLogic = botCode.replace(/module\.exports.*/g, '').replace(/class AccountingBot[\s\S]*/, '');
eval(pureLogic);

const sender = "Angel Molina";
const expDir = path.join(__dirname, 'data/expedientes/Angel_Molina');

if (fs.existsSync(expDir)) {
    const files = fs.readdirSync(expDir).filter(f => f.endsWith('.json'));
    let validDate = null;
    let cyclesBuilt = 0;

    for (const file of files) {
        const dateStr = file.replace('.json', '');
        console.log(`Reconciliando y armando ciclos para ${dateStr}...`);
        
        let exp = loadExpediente(sender, dateStr);
        reconcileBankReceipts(exp);
        saveExpediente(sender, dateStr, exp);
        
        runCycleApproximation(sender, dateStr);
        computeOperatingStats(sender, dateStr);
        
        exp = loadExpediente(sender, dateStr);
        if (exp.cycles.length > 0) {
            validDate = dateStr;
            cyclesBuilt += exp.cycles.length;
        } else if (!validDate && exp.orders.length > 0) {
            validDate = dateStr; // Fallback if no cycles but has orders
        }
    }

    console.log(`Total de ciclos armados en esta tanda de OCR: ${cyclesBuilt}`);

    if (validDate) {
        console.log(`Generando Excel para la fecha: ${validDate}`);
        exportExpedienteToExcel(sender, validDate).then(p => {
            console.log('📂 EXCEL FINAL GENERADO EN:', p);
        }).catch(console.error);
    } else {
        console.log("No hay data válida para generar el Excel en estas 47 fotos.");
    }
}
