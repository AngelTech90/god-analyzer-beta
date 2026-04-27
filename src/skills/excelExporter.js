const fs = require('fs');
const path = require('path');
const ExcelJS = require('exceljs');

function sanitizeName(name) {
    return name.replace(/[^a-zA-Z0-9]/g, '_');
}

function getOrderUid(o) {
    if (o.order_uid) return o.order_uid;
    return `${o.image_hash}_${o.sub_index || 0}`;
}

async function exportExpedienteToExcel(senderName, targetDateStr = null) {
    let dateStr = targetDateStr;
    const sanName = sanitizeName(senderName);
    const projectRoot = require('path').resolve(__dirname, '..', '..');
    const expDir = require('path').join(projectRoot, 'data', 'expedientes', sanName);
    
    if (!dateStr) {
        if (require('fs').existsSync(expDir)) {
            const files = require('fs').readdirSync(expDir).filter(f => f.endsWith('.json')).sort().reverse();
            if (files.length > 0) {
                dateStr = files[0].replace('.json', ''); // Agarra el último día con datos reales
            } else {
                dateStr = new Date().toISOString().split('T')[0];
            }
        } else {
            dateStr = new Date().toISOString().split('T')[0];
        }
    }
        const jsonPath = path.join(projectRoot, 'data', 'expedientes', sanName, `${dateStr}.json`);

    if (!fs.existsSync(jsonPath)) return null;

    let expediente;
    try {
        expediente = JSON.parse(fs.readFileSync(jsonPath, 'utf8'));
    } catch (err) {
        return null;
    }

    if (!expediente || !expediente.cycles || expediente.cycles.length === 0) return null;

    const workbook = new ExcelJS.Workbook();
    
    // --- HOJA 1: OPERATIVA ---
    const opSheet = workbook.addWorksheet('Operativa');
    opSheet.columns = [
        { header: 'Ciclo / Tipo', key: 'col1', width: 20 },
        { header: 'Fecha y Hora', key: 'col2', width: 22 },
        { header: 'Contraparte', key: 'col3', width: 20 },
        { header: 'ID de Orden', key: 'col4', width: 25 },
        { header: 'Método / Banco', key: 'col5', width: 18 },
        { header: 'Ref. Bancaria', key: 'col6', width: 18 },
        { header: 'Precio Bs', key: 'col7', width: 15 },
        { header: 'Monto Bs', key: 'col8', width: 18 },
        { header: 'Monto USDT', key: 'col9', width: 15 },
        { header: 'Directa', key: 'col10', width: 12 }
    ];

    opSheet.getRow(1).font = { bold: true, color: { argb: 'FFFFFFFF' } };
    opSheet.getRow(1).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF333333' } };

    const findOrder = (uid) => expediente.orders.find(o => getOrderUid(o) === uid);

    expediente.cycles.forEach(cycle => {
        const headerRow = opSheet.addRow([`Ciclo #${cycle.cycle_id} ${cycle.is_partial ? '(PARCIAL)' : ''}`, '', '', '', '', '', '', '', '', '']);
        headerRow.font = { bold: true, size: 12 };
        headerRow.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFEFEFEF' } };

        const sellOrder = findOrder(cycle.sell_order);
        if (sellOrder) {
            opSheet.addRow([
                '🔴 VENTA (Inicio)',
                sellOrder.timestamp ? sellOrder.timestamp.replace('T', ' ') : 'N/A',
                sellOrder.counterpart || 'N/A',
                sellOrder.order_number || 'N/A',
                sellOrder.bank || 'N/A',
                sellOrder.bank_reference || 'N/A',
                sellOrder.unit_price || cycle.sell_price,
                sellOrder.fiat_amount || 'N/A',
                sellOrder.usdt_amount || cycle.sell_usdt,
                sellOrder.is_direct ? 'SÍ' : 'NO'
            ]);
        }

        if (cycle.buy_orders) {
            cycle.buy_orders.forEach(buyUid => {
                const buyOrder = findOrder(buyUid);
                if (buyOrder) {
                    opSheet.addRow([
                        '🟢 COMPRA',
                        buyOrder.timestamp ? buyOrder.timestamp.replace('T', ' ') : 'N/A',
                        buyOrder.counterpart || 'N/A',
                        buyOrder.order_number || 'N/A',
                        buyOrder.bank || 'N/A',
                        buyOrder.bank_reference || 'N/A',
                        buyOrder.unit_price || 'N/A',
                        buyOrder.fiat_amount || 'N/A',
                        buyOrder.usdt_amount || 'N/A',
                        buyOrder.is_direct ? 'SÍ' : 'NO'
                    ]);
                }
            });
        }
        opSheet.addRow([]);
    });

    // --- HOJA 2: CONTABILIDAD ---
    const contSheet = workbook.addWorksheet('Contabilidad');
    contSheet.getColumn('A').width = 28;
    contSheet.getColumn('B').width = 18;

    let currentRow = 2;

    expediente.cycles.forEach(cycle => {
        contSheet.getCell(`A${currentRow}`).value = `CICLO #${cycle.cycle_id}`;
        contSheet.getCell(`A${currentRow}`).font = { bold: true, size: 14 };
        
        contSheet.getCell(`A${currentRow + 1}`).value = "Precio Venta Inicio:";
        contSheet.getCell(`B${currentRow + 1}`).value = `${cycle.sell_price} Bs`;

        contSheet.getCell(`A${currentRow + 2}`).value = "Ganancia Total del Ciclo:";
        contSheet.getCell(`B${currentRow + 2}`).value = `${(cycle.net_profit_ves || 0).toFixed(2)} Bs / ${(cycle.net_profit_usdt || 0).toFixed(2)} USDT`;
        contSheet.getCell(`B${currentRow + 2}`).font = { bold: true, color: { argb: (cycle.net_profit_ves >= 0 ? 'FF008800' : 'FFFF0000') } };

        contSheet.getCell(`A${currentRow + 3}`).value = "Tiempo del Ciclo (min):";
        contSheet.getCell(`B${currentRow + 3}`).value = cycle.cycle_time_min || 'N/A';

        contSheet.getCell(`A${currentRow + 4}`).value = "Volumen Total (USDT):";
        contSheet.getCell(`B${currentRow + 4}`).value = cycle.sell_usdt ? (cycle.sell_usdt + (cycle.matched_usdt || 0)) : 'N/A';

        if (cycle.note) {
            contSheet.getCell(`A${currentRow + 5}`).value = `⚠️ Nota: ${cycle.note}`;
            contSheet.getCell(`A${currentRow + 5}`).font = { color: { argb: 'FFD2691E' } };
        }

        if (cycle.per_order_profit && cycle.per_order_profit.length > 0) {
            let colIndex = 4;
            cycle.per_order_profit.forEach(profitData => {
                const profitPct = (profitData.profit_per_usdt / profitData.buy_price) * 100 || 0;
                const profitUsdt = (profitData.profit_ves / cycle.sell_price) || 0;
                const buyAmount = profitData.usdt_amount || 0;

                const cTop = contSheet.getCell(currentRow, colIndex);
                const cMid = contSheet.getCell(currentRow + 1, colIndex);
                const cBot = contSheet.getCell(currentRow + 2, colIndex);

                cTop.value = `${profitPct > 0 ? '+' : ''}${profitPct.toFixed(2)}%`;
                cTop.alignment = { horizontal: 'center' };
                cTop.font = { bold: true };

                cMid.value = `${profitUsdt > 0 ? '+' : ''}${profitUsdt.toFixed(2)} USDT`;
                cMid.alignment = { horizontal: 'center', vertical: 'middle' };
                cMid.border = { top: {style:'medium'}, left: {style:'medium'}, bottom: {style:'medium'}, right: {style:'medium'} };
                
                if (profitUsdt > 0) {
                    cMid.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFCCFFCC' } };
                    cMid.font = { color: { argb: 'FF006600' }, bold: true };
                } else if (profitUsdt < 0) {
                    cMid.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFFFCCCC' } };
                    cMid.font = { color: { argb: 'FFCC0000' }, bold: true };
                } else {
                    cMid.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFEEEEEE' } };
                }

                cBot.value = `${buyAmount.toFixed(2)} USDT`;
                cBot.alignment = { horizontal: 'center' };

                contSheet.getColumn(colIndex).width = 18;
                colIndex += 2;
            });
        }
        currentRow += 8;
    });

    // --- HOJA 3: VISION GENERAL ---
    const vgSheet = workbook.addWorksheet('Visión General');
    vgSheet.getColumn('A').width = 35;
    vgSheet.getColumn('B').width = 25;

    const stats = expediente.stats || {};
    const totalProfitVes = expediente.cycles.reduce((sum, c) => sum + (c.net_profit_ves || 0), 0);
    const totalTime = stats.total_operating_time_min || 0;
    const avgTime = stats.avg_cycle_time_min || 0;
    const totalVol = stats.total_volume_usdt || 0;

    const vgData = [
        ["📊 DASHBOARD DIARIO", ""],
        ["", ""],
        ["Ganancias Totales del Día (VES):", `${totalProfitVes.toFixed(2)} Bs`],
        ["Tiempo Total Operando (min):", `${totalTime}`],
        ["Tiempo Promedio por Ciclo (min):", `${avgTime}`],
        ["Volumen Total Movido (USDT):", `${totalVol.toFixed(2)}`]
    ];

    vgData.forEach((row, i) => {
        const r = vgSheet.addRow(row);
        if (i === 0) {
            r.getCell(1).font = { bold: true, size: 16 };
        } else {
            r.getCell(1).font = { bold: true, size: 12 };
            r.getCell(2).font = { bold: true, size: 12, color: { argb: 'FF004488' } };
            r.getCell(2).alignment = { horizontal: 'right' };
        }
    });

    const exportDir = path.join(projectRoot, 'data', 'exports');
    if (!fs.existsSync(exportDir)) fs.mkdirSync(exportDir, { recursive: true });

    const exportPath = path.join(exportDir, `Operativa_${sanName}_${dateStr}.xlsx`);
    await workbook.xlsx.writeFile(exportPath);
    return exportPath;
}

module.exports = { exportExpedienteToExcel };
