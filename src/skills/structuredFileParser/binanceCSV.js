/**
 * Binance CSV Parser (also handles XLSX via same column schema)
 * 
 * Column schema (from ZIP):
 *   Número de Pedido, Tipo de orden, Activo, Tipo de Fiat, Precio Total,
 *   Precio, Cantidad, Tipo de cambio, Tarifa de creador, Comisión de tomador,
 *   Contraparte, Estado, Hora de creación
 * 
 * Date format: "26-04-06 17:35:02" (YY-MM-DD HH:MM:SS)
 * Filtering: Skip Cancelled / System cancelled. Only USDT + VES.
 */

const fs = require('fs');
const path = require('path');
const { parseBinanceDate } = require('./dateUtils');

const VALID_STATUSES = ['completed'];
const SKIP_STATUSES = ['cancelled', 'system cancelled'];

/**
 * Parse a CSV line respecting quoted fields (same as banescoCSV).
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
  let content;
  const ext = path.extname(filePath).toLowerCase();

  if (ext === '.xlsx') {
    // For XLSX, we need exceljs (already in package.json)
    return parseXLSX(filePath);
  }

  const raw = fs.readFileSync(filePath, 'utf8');
  content = raw.replace(/^\uFEFF/, ''); // Remove BOM
  const lines = content.split(/\r?\n/).filter(l => l.trim());

  const records = [];
  const warnings = [];
  let skipped = 0;
  let headerFound = false;
  let columnMap = {};

  for (const line of lines) {
    const fields = parseCSVLine(line);

    // Detect header
    if (!headerFound) {
      const firstLower = (fields[0] || '').toLowerCase();
      if (firstLower.includes('número de pedido') || firstLower.includes('numero de pedido')) {
        headerFound = true;
        // Build column map
        for (let i = 0; i < fields.length; i++) {
          columnMap[fields[i].toLowerCase().trim()] = i;
        }
        continue;
      }
      continue;
    }

    if (fields.length < 10) {
      skipped++;
      continue;
    }

    const getCol = (name) => {
      const idx = columnMap[name];
      return idx !== undefined ? fields[idx] : null;
    };

    const orderNumber = getCol('número de pedido') || getCol('numero de pedido') || fields[0];
    const orderType = (getCol('tipo de orden') || fields[1] || '').toLowerCase();
    const asset = getCol('activo') || fields[2];
    const fiatType = getCol('tipo de fiat') || fields[3];
    const fiatAmount = parseFloat(getCol('precio total') || fields[4]) || 0;
    const unitPrice = parseFloat(getCol('precio') || fields[5]) || 0;
    const quantity = parseFloat(getCol('cantidad') || fields[6]) || 0;
    const makerFee = parseFloat(getCol('tarifa de creador') || fields[8]) || 0;
    const takerFee = parseFloat(getCol('comisión de tomador') || fields[9]) || 0;
    const counterparty = getCol('contraparte') || fields[10];
    const status = (getCol('estado') || fields[11] || '').toLowerCase();
    const rawDate = getCol('hora de creación') || getCol('hora de creacion') || fields[12];

    // Filter: skip cancelled orders
    if (SKIP_STATUSES.includes(status)) {
      skipped++;
      continue;
    }

    // Filter: only USDT + VES
    if (asset && asset.toUpperCase() !== 'USDT') {
      skipped++;
      continue;
    }
    if (fiatType && fiatType.toUpperCase() !== 'VES') {
      skipped++;
      continue;
    }

    const commission = makerFee + takerFee;

    const record = {
      source: 'binance_csv',
      order_number: orderNumber,
      order_type: orderType === 'sell' ? 'sell' : 'buy',
      asset: asset || 'USDT',
      fiat_type: fiatType || 'VES',
      fiat_amount: fiatAmount,
      unit_price: unitPrice,
      usdt_amount: quantity,
      commission_usdt: commission,
      counterparty: counterparty || null,
      status: status === 'completed' ? 'completed' : status,
      created_at: parseBinanceDate(rawDate),
    };

    records.push(record);
  }

  return {
    records,
    meta: {
      source: path.basename(filePath),
      bank: 'binance',
      row_count: records.length,
      skipped,
      warnings,
    },
  };
}

function parseXLSX(filePath) {
  // Use exceljs to read XLSX with same column schema
  const ExcelJS = require('exceljs');
  const workbook = new ExcelJS.Workbook();

  // Synchronous approach: read file, parse with exceljs
  const buffer = fs.readFileSync(filePath);
  const records = [];
  const warnings = [];
  let skipped = 0;

  return workbook.xlsx.load(buffer).then(() => {
    const worksheet = workbook.getWorksheet(1);
    if (!worksheet) {
      return { records: [], meta: { source: path.basename(filePath), bank: 'binance', row_count: 0, skipped: 0, warnings: ['No worksheet found'] } };
    }

    let headerRow = null;
    let columnMap = {};

    worksheet.eachRow((row, rowNumber) => {
      const values = row.values.slice(1); // exceljs rows are 1-indexed, values[0] is undefined

      // Detect header
      if (!headerRow) {
        const first = String(values[0] || '').toLowerCase();
        if (first.includes('número de pedido') || first.includes('numero de pedido')) {
          headerRow = rowNumber;
          for (let i = 0; i < values.length; i++) {
            columnMap[String(values[i] || '').toLowerCase().trim()] = i;
          }
          return;
        }
        return;
      }

      if (values.length < 10) {
        skipped++;
        return;
      }

      const getCol = (name) => {
        const idx = columnMap[name];
        return idx !== undefined ? values[idx] : null;
      };

      const orderNumber = String(getCol('número de pedido') || getCol('numero de pedido') || values[0] || '');
      const orderType = String(getCol('tipo de orden') || values[1] || '').toLowerCase();
      const asset = String(getCol('activo') || values[2] || '');
      const fiatType = String(getCol('tipo de fiat') || values[3] || '');
      const fiatAmount = parseFloat(getCol('precio total') || values[4]) || 0;
      const unitPrice = parseFloat(getCol('precio') || values[5]) || 0;
      const quantity = parseFloat(getCol('cantidad') || values[6]) || 0;
      const makerFee = parseFloat(getCol('tarifa de creador') || values[8]) || 0;
      const takerFee = parseFloat(getCol('comisión de tomador') || values[9]) || 0;
      const counterparty = String(getCol('contraparte') || values[10] || '');
      const status = String(getCol('estado') || values[11] || '').toLowerCase();
      const rawDate = String(getCol('hora de creación') || getCol('hora de creacion') || values[12] || '');

      if (SKIP_STATUSES.includes(status)) { skipped++; return; }
      if (asset && asset.toUpperCase() !== 'USDT') { skipped++; return; }
      if (fiatType && fiatType.toUpperCase() !== 'VES') { skipped++; return; }

      records.push({
        source: 'binance_xlsx',
        order_number: orderNumber,
        order_type: orderType === 'sell' ? 'sell' : 'buy',
        asset: asset || 'USDT',
        fiat_type: fiatType || 'VES',
        fiat_amount: fiatAmount,
        unit_price: unitPrice,
        usdt_amount: quantity,
        commission_usdt: makerFee + takerFee,
        counterparty: counterparty || null,
        status: status === 'completed' ? 'completed' : status,
        created_at: parseBinanceDate(rawDate),
      });
    });

    return {
      records,
      meta: {
        source: path.basename(filePath),
        bank: 'binance',
        row_count: records.length,
        skipped,
        warnings,
      },
    };
  });
}

module.exports = { parse };

// CLI test
if (require.main === module) {
  const file = process.argv[2];
  if (!file) {
    console.error('Usage: node binanceCSV.js <csv_or_xlsx_file>');
    process.exit(1);
  }

  const result = parse(file);
  if (result.then) {
    // XLSX returns a promise
    result.then(r => {
      console.log(`Parsed ${r.meta.row_count} records (${r.meta.skipped} skipped)`);
      console.log('Sample:', JSON.stringify(r.records.slice(0, 3), null, 2));
      const types = {};
      for (const rec of r.records) { types[rec.order_type] = (types[rec.order_type] || 0) + 1; }
      console.log('Order types:', types);
    });
  } else {
    console.log(`Parsed ${result.meta.row_count} records (${result.meta.skipped} skipped)`);
    console.log('Sample:', JSON.stringify(result.records.slice(0, 3), null, 2));
    const types = {};
    for (const r of result.records) { types[r.order_type] = (types[r.order_type] || 0) + 1; }
    console.log('Order types:', types);
  }
}
