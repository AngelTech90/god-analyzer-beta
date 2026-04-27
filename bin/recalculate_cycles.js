const fs = require('fs');
const path = require('path');
const { exportExpedienteToExcel } = require('../src/skills/excelExporter');

// Inyectamos el bot desde su propia carpeta para que resuelva bien los require
const cwd = process.cwd();
process.chdir(path.join(__dirname, '..', 'src/orchestrators'));
const botCode = fs.readFileSync('accountingBot.js', 'utf8');
eval(botCode.replace(/module\.exports.*/g, '').replace(/class AccountingBot[\s\S]*/, ''));
process.chdir(cwd);

const sender = 'Angel Molina';
const expDir = path.join(__dirname, '..', 'data/expedientes/Angel_Molina');
const files = fs.readdirSync(expDir).filter(f => f.endsWith('.json'));

if (files.length > 0) {
    const targetDate = files[0].replace('.json', '');
    console.log(`\n🔄 Recalculando todos los ciclos con la nueva regla libre (1%)...`);
    
    let exp = loadExpediente(sender, targetDate);
    exp.cycles = [];
    saveExpediente(sender, targetDate, exp);

    runCycleApproximation(sender, targetDate);
    computeOperatingStats(sender, targetDate);

    exp = loadExpediente(sender, targetDate);
    console.log('\n=== RESULTADO DEL RECALCULO ===');
    console.log('Ciclos Armados:', exp.cycles.length);
    console.log('Ganancia Total Neta (VES):', exp.cycles.reduce((s,c) => s + (c.net_profit_ves || 0), 0).toFixed(2));

    exportExpedienteToExcel(sender, targetDate).then(p => {
        console.log('📂 EXCEL DE PRODUCCIÓN GENERADO EN:', p);
    }).catch(console.error);
}
