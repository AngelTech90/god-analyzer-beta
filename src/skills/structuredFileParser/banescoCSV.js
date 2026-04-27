/**
 * Banesco CSV Parser
 * 
 * File structure:
 *   SEP=,                          ← Excel separator hint (skip)
 *   FECHA,REFERENCIA,DESCRIPCION,MONTO
 *   "01/04/2026","60918083549","TRF.OB ...","Bs. -100,00"
 * 
 * Amount format: "Bs. -1.234,56" (dot=thousand, comma=decimal, sign prefix)
 * Commission rows: DESCRIPCION starts with "COM. " — pair with previous tx by reference.
 */

const fs = require('fs');
const path = require('path');
const { adjustBanescoDate, parseVenezuelanDate } = require('./dateUtils');

// Transaction type detection patterns
const TX_TYPE_MAP = [
  { pattern: /^COM\. /, type: 'commission' },
  { pattern: /PAGO MOVIL CCE/, type: 'pago_movil' },
  { pattern: /Banesco Pago Movil/i, type: 'pago_movil' },
  { pattern: /TRF\.MB/, type: 'transfer_interbank' },
  { pattern: /TRF\.OB/, type: 'transfer_own_bank' },
  { pattern: /TRANS\.CTAS\. A TERCEROS/, type: 'transfer_own_bank' },
  { pattern: /MOVISTAR|DIGITEL|CANTV/, type: 'utility_payment' },
];

function detectTxType(description) {
  for (const { pattern, type } of TX_TYPE_MAP) {
    if (pattern.test(description)) return type;
  }
  return 'other';
}

/**
 * Parse Banesco amount string: "Bs. -1.234,56" → -1234.56
 */
function parseBanescoAmount(amountStr) {
  if (!amountStr) return 0;
  let s = amountStr.replace(/^Bs\.?\s*/, '').trim();
  
  // Determine sign
  const negative = s.startsWith('-');
  s = s.replace(/^[+-]\s*/, '');
  
  // Remove thousand separators (dots), replace decimal comma with dot
  s = s.replace(/\./g, '').replace(',', '.');
  
  const val = parseFloat(s);
  return isNaN(val) ? 0 : (negative ? -val : val);
}

/**
 * Parse a single CSV line respecting quoted fields.
 */
function parseCSVLine(line) {
  const fields = [];
  let current = '';
  let inQuotes = false;

  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && i + 1 < line.length && line[i + 1] === '"') {
        current += '"';
        i++;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === ',' && !inQuotes) {
      fields.push(current.trim());
      current = '';
    } else {
      current += ch;
    }
  }
  fields.push(current.trim());
  return fields;
}

function parse(filePath) {
  const raw = fs.readFileSync(filePath, 'utf8');
  // Remove BOM if present
  const content = raw.replace(/^\uFEFF/, '');
  const lines = content.split(/\r?\n/).filter(l => l.trim());

  const records = [];
  const warnings = [];
  let skipped = 0;
  let headerFound = false;

  for (const line of lines) {
    // Skip SEP= line
    if (line.startsWith('SEP=')) continue;

    // Skip header line
    if (!headerFound && line.includes('FECHA') && line.includes('REFERENCIA')) {
      headerFound = true;
      continue;
    }

    if (!headerFound) continue;

    const fields = parseCSVLine(line);
    if (fields.length < 4) {
      skipped++;
      continue;
    }

    const [rawDate, reference, description, rawAmount] = fields;
    const adjustedDate = adjustBanescoDate(rawDate);
    const amount = parseBanescoAmount(rawAmount);
    const txType = detectTxType(description);
    const direction = amount < 0 ? 'debit' : 'credit';

    const record = {
      source: 'banesco_csv',
      bank: 'banesco',
      date: parseVenezuelanDate(adjustedDate),
      reference,
      description,
      tx_type: txType,
      direction,
      amount_ves: Math.abs(amount),
      commission_ves: null,
      total_debit_ves: null,
      is_commission_row: txType === 'commission',
      raw_amount_str: rawAmount,
    };

    records.push(record);
  }

  // Pair commission rows with their parent transaction
  for (let i = 1; i < records.length; i++) {
    if (records[i].is_commission_row && records[i].reference === records[i - 1].reference) {
      records[i - 1].commission_ves = records[i].amount_ves;
      records[i - 1].total_debit_ves = records[i - 1].amount_ves + records[i].amount_ves;
    }
  }

  return {
    records,
    meta: {
      source: path.basename(filePath),
      bank: 'banesco',
      row_count: records.length,
      skipped,
      warnings,
    },
  };
}

module.exports = { parse };

// CLI test: node src/skills/structuredFileParser/banescoCSV.js <file>
if (require.main === module) {
  const file = process.argv[2];
  if (!file) {
    console.error('Usage: node banescoCSV.js <csv_file>');
    process.exit(1);
  }
  const result = parse(file);
  console.log(`Parsed ${result.meta.row_count} records (${result.meta.skipped} skipped)`);
  console.log(`Sample:`, JSON.stringify(result.records.slice(0, 3), null, 2));
  
  // Summary stats
  const types = {};
  for (const r of result.records) {
    types[r.tx_type] = (types[r.tx_type] || 0) + 1;
  }
  console.log('Transaction types:', types);
}
