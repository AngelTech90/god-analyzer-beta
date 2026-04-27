/**
 * Structured File Parser — Entry Point
 * Parses CSV, XLSX, PDF financial documents into normalized transaction records.
 * 
 * Usage: const { parseFile } = require('./index');
 *        const result = await parseFile('/path/to/file.csv', { bank: 'banesco' });
 * 
 * Returns: { records: [...], meta: { source, bank, row_count, skipped, warnings } }
 */

const path = require('path');
const { detectBankFromFilename } = require('./dateUtils');
const { preExtractZip } = require('./zipHandler');

// Parser registry
const PARSERS = {
  banesco_csv: require('./banescoCSV'),
  binance_csv: require('./binanceCSV'),
  mercantil_xlsx: require('./mercantilXLSX'),
};

function detectFileType(filePath) {
  const ext = path.extname(filePath).toLowerCase();
  switch (ext) {
    case '.csv': return 'csv';
    case '.xlsx': case '.xls': return 'xlsx';
    case '.pdf': return 'pdf';
    case '.zip': return 'zip';
    default: return null;
  }
}

function selectParser(fileType, bank) {
  if (fileType === 'csv' && bank === 'banesco') return PARSERS.banesco_csv;
  if (fileType === 'csv' && bank === 'binance') return PARSERS.binance_csv;
  if (fileType === 'xlsx' && bank === 'mercantil') return PARSERS.mercantil_xlsx;
  if (fileType === 'xlsx' && bank === 'binance') return PARSERS.binance_csv; // same schema
  // PDF parsers would go here (delegated to Python subprocess)
  return null;
}

async function parseFile(filePath, options = {}) {
  const fileType = detectFileType(filePath);
  if (!fileType) {
    return { records: [], meta: { source: filePath, error: `Unsupported file type: ${path.extname(filePath)}` } };
  }

  // ZIP: extract and parse each file inside
  if (fileType === 'zip') {
    const extracted = await preExtractZip(filePath);
    const allRecords = [];
    const allWarnings = [];

    for (const { path: extractedPath, type } of extracted) {
      const innerBank = options.bank || detectBankFromFilename(extractedPath);
      const result = await parseFile(extractedPath, { bank: innerBank });
      allRecords.push(...result.records);
      if (result.meta.warnings) allWarnings.push(...result.meta.warnings);
    }

    return {
      records: allRecords,
      meta: {
        source: `zip:${path.basename(filePath)}`,
        bank: options.bank || 'mixed',
        row_count: allRecords.length,
        skipped: 0,
        warnings: allWarnings,
      },
    };
  }

  const bank = options.bank || detectBankFromFilename(filePath);
  const parser = selectParser(fileType, bank);

  if (!parser) {
    return {
      records: [],
      meta: {
        source: path.basename(filePath),
        bank,
        error: `No parser for ${fileType}/${bank}`,
        row_count: 0,
        skipped: 0,
        warnings: [`No parser available for ${fileType} + ${bank}`],
      },
    };
  }

  return parser.parse(filePath, { bank });
}

module.exports = { parseFile, detectFileType, selectParser };
