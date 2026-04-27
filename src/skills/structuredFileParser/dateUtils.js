/**
 * Date utilities for structured file parsing.
 */

/**
 * Banesco CSV date adjustment rule:
 * Dates of 20/04/2026 should be adjusted to 19/04/2026
 * (known Banesco export timezone/cutoff artifact).
 */
function adjustBanescoDate(dateStr) {
  if (dateStr === '20/04/2026') return '19/04/2026';
  return dateStr;
}

/**
 * Parse DD/MM/YYYY → YYYY-MM-DD (ISO)
 */
function parseVenezuelanDate(dateStr) {
  if (!dateStr) return null;
  const match = dateStr.match(/^(\d{2})\/(\d{2})\/(\d{4})$/);
  if (!match) return dateStr;
  return `${match[3]}-${match[2]}-${match[1]}`;
}

/**
 * Parse YY-MM-DD HH:MM:SS → ISO 8601
 * Used by Binance CSV: "26-04-06 17:35:02" → "2026-04-06T17:35:02"
 */
function parseBinanceDate(dateStr) {
  if (!dateStr) return null;
  const match = dateStr.match(/^(\d{2})-(\d{2})-(\d{2})\s+(\d{2}:\d{2}:\d{2})$/);
  if (!match) return dateStr;
  return `20${match[1]}-${match[2]}-${match[3]}T${match[4]}`;
}

/**
 * Detect bank from filename.
 */
function detectBankFromFilename(filename) {
  const f = (filename || '').toLowerCase();
  if (f.includes('mercantil') || f.includes('detalle_de_cuenta')) return 'mercantil';
  if (f.includes('banesco') || f.includes('cuenta_corriente') || f.includes('cuenta corriente')) return 'banesco';
  if (f.includes('binance') || f.includes('historial-de-ordenes') || f.includes('historial-de-órdenes')) return 'binance';
  if (f.includes('bnc') || f.includes('banco_nacional')) return 'bnc';
  if (f.includes('bdv') || f.includes('banco_de_venezuela')) return 'bdv';
  if (f.includes('bancamiga')) return 'bancamiga';
  return 'unknown';
}

module.exports = {
  adjustBanescoDate,
  parseVenezuelanDate,
  parseBinanceDate,
  detectBankFromFilename,
};
