/**
 * Attachment Classifier (PRD-006)
 * 
 * Classifies WhatsApp attachments by file type and detects bank source.
 * Used by the router to prioritize structured files over images.
 */

const path = require('path');
const fs = require('fs');

const STRUCTURED_EXTENSIONS = ['.pdf', '.xlsx', '.xls', '.csv', '.zip'];
const IMAGE_EXTENSIONS = ['.png', '.jpg', '.jpeg', '.webp'];
const VIDEO_EXTENSIONS = ['.mp4', '.mov', '.avi'];

/**
 * Classify an attachment into: 'structured', 'image', or 'video'.
 */
function classifyAttachment(filename, mimeType) {
  const ext = path.extname(filename || '').toLowerCase();

  if (STRUCTURED_EXTENSIONS.includes(ext)) return 'structured';
  if (IMAGE_EXTENSIONS.includes(ext)) return 'image';
  if (VIDEO_EXTENSIONS.includes(ext)) return 'video';

  // MIME type fallback
  if (mimeType) {
    if (mimeType.includes('spreadsheet') || mimeType.includes('excel')) return 'structured';
    if (mimeType.includes('pdf')) return 'structured';
    if (mimeType.includes('csv') || mimeType.includes('text/plain')) {
      // Only if filename suggests financial data
      if (/cuenta|corriente|historial|binance/i.test(filename || '')) return 'structured';
    }
    if (mimeType.includes('video')) return 'video';
  }

  return 'image'; // default: try OCR
}

/**
 * Detect bank from filename and optionally from file content preview.
 */
function detectBankFromFile(filename, firstBytes) {
  const f = (filename || '').toLowerCase();

  // Filename-based detection
  if (f.includes('mercantil') || f.includes('detalle_de_cuenta')) return 'mercantil';
  if (f.includes('banesco') || f.includes('cuenta_corriente') || f.includes('cuenta corriente')) return 'banesco';
  if (f.includes('binance') || f.includes('historial-de-ordenes') || f.includes('historial-de-órdenes') || f.includes('c2c')) return 'binance';
  if (f.includes('bnc') || f.includes('banco_nacional')) return 'bnc';
  if (f.includes('bdv') || f.includes('banco_de_venezuela')) return 'bdv';
  if (f.includes('bancamiga')) return 'bancamiga';

  // Content-based detection for ambiguous filenames
  if (firstBytes) {
    const preview = firstBytes.toLowerCase();
    if (preview.includes('mercantil')) return 'mercantil';
    if (preview.includes('banesco')) return 'banesco';
    if (preview.includes('número de pedido') || preview.includes('tipo de orden')) return 'binance';
    if (preview.includes('bnc')) return 'bnc';
  }

  return 'unknown';
}

/**
 * Read first N bytes of a text file for content-based bank detection.
 */
function previewFileContent(filePath, maxBytes = 500) {
  try {
    const fd = fs.openSync(filePath, 'r');
    const buf = Buffer.alloc(maxBytes);
    const bytesRead = fs.readSync(fd, buf, 0, maxBytes, 0);
    fs.closeSync(fd);
    return buf.toString('utf8', 0, bytesRead);
  } catch {
    return null;
  }
}

module.exports = {
  classifyAttachment,
  detectBankFromFile,
  previewFileContent,
  STRUCTURED_EXTENSIONS,
  IMAGE_EXTENSIONS,
  VIDEO_EXTENSIONS,
};
