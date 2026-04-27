/**
 * Mercantil XLSX Parser
 * 
 * File structure:
 *   Rows 0-7: metadata header (account number, balances) — skip
 *   Row 8: column headers ['Tipo', 'Fecha', 'Referencia', 'Descripción', 'Monto Bs.']
 *   Row 9+: transaction data
 * 
 * NC = Credit (Nota de Crédito), ND = Debit (Nota de Débito)
 * Reference "000000000000000" = system entry (skip)
 */

const fs = require('fs');
const path = require('path');
const { parseVenezuelanDate } = require('./dateUtils');

// Transaction type mapping
const TX_TYPE_MAP = {
  'PAGO A TERCEROS VIA INTERNET': 'transfer_interbank',
  'CREDITO INMEDIATO CAMARA DE COMPENSACION': 'transfer_received',
  'PAGO MOVIL INTERBANCARIO': 'pago_movil',
  'PAGO MOVIL COMERCIO-PERSONA INTERB.': 'pago_movil',
  'COMISION POR TRANSFERENCIA DE FONDOS': 'commission',
  'COMISION PAGO MOVIL INTERBANCARIO': 'commission',
  'PAGO ESPECIAL': 'utility_payment',
};

const SKIP_DESCRIPTIONS = ['SALDO INICIAL', 'SALDO FINAL'];

function detectTxType(description) {
  if (!description) return 'other';
  const upper = description.toUpperCase().trim();
  
  for (const [pattern, type] of Object.entries(TX_TYPE_MAP)) {
    if (upper.includes(pattern)) return type;
  }
  
  if (upper.startsWith('COMISION')) return 'commission';
  return 'other';
}

async function parse(filePath) {
  const ExcelJS = require('exceljs');
  const workbook = new ExcelJS.Workbook();
  const buffer = fs.readFileSync(filePath);

  await workbook.xlsx.load(buffer);

  const worksheet = workbook.getWorksheet(1);
  if (!worksheet) {
    return {
      records: [],
      meta: { source: path.basename(filePath), bank: 'mercantil', row_count: 0, skipped: 0, warnings: ['No worksheet found'] },
    };
  }

  const records = [];
  const warnings = [];
  let skipped = 0;
  let headerRow = null;

  worksheet.eachRow((row, rowNumber) => {
    const values = row.values.slice(1); // exceljs is 1-indexed

    // Detect header row: look for 'Tipo' in first column
    if (!headerRow) {
      const first = String(values[0] || '').trim();
      if (first === 'Tipo') {
        headerRow = rowNumber;
        return;
      }
      return;
    }

    // Data rows
    if (values.length < 5) {
      skipped++;
      return;
    }

    const tipo = String(values[0] || '').trim();
    const rawDate = String(values[1] || '').trim();
    const reference = String(values[2] || '').trim();
    const description = String(values[3] || '').trim();
    const amount = parseFloat(values[4]) || 0;

    // Skip system entries
    if (reference === '000000000000000') {
      skipped++;
      return;
    }

    // Skip SALDO entries
    if (SKIP_DESCRIPTIONS.some(s => description.toUpperCase().includes(s))) {
      skipped++;
      return;
    }

    const txType = detectTxType(description);
    const direction = tipo === 'NC' ? 'credit' : 'debit';

    records.push({
      source: 'mercantil_xlsx',
      bank: 'mercantil',
      tipo,
      date: parseVenezuelanDate(rawDate),
      reference: reference.replace(/^0+/, '') || reference, // Strip leading zeros for matching
      reference_full: reference, // Keep full padded reference too
      description,
      tx_type: txType,
      direction,
      amount_ves: Math.abs(amount),
    });
  });

  return {
    records,
    meta: {
      source: path.basename(filePath),
      bank: 'mercantil',
      row_count: records.length,
      skipped,
      warnings,
    },
  };
}

module.exports = { parse };

// CLI test
if (require.main === module) {
  const file = process.argv[2];
  if (!file) {
    console.error('Usage: node mercantilXLSX.js <xlsx_file>');
    process.exit(1);
  }

  parse(file).then(result => {
    console.log(`Parsed ${result.meta.row_count} records (${result.meta.skipped} skipped)`);
    console.log('Sample:', JSON.stringify(result.records.slice(0, 5), null, 2));
    const types = {};
    for (const r of result.records) { types[r.tx_type] = (types[r.tx_type] || 0) + 1; }
    console.log('Transaction types:', types);
  });
}
