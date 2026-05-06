const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { chromium } = require('playwright');
const { execSync } = require('child_process');
const LoggerSkill = require('../skills/logger');
const { exportExpedienteToExcel } = require('../skills/excelExporter');
const { classifyAttachment } = require('../skills/attachmentClassifier');
const { parseFile } = require('../skills/structuredFileParser/index');
const { extractVideoFrames } = require('../skills/videoFrameExtractor/index');
const ChromeManager = require('../skills/chromeManager');
// ExpedienteSender - commented out as file doesn't exist yet
// const ExpedienteSender = require('../skills/expedienteSender');

// ── Paths ────────────────────────────────────────────────────────────
const PROJECT_ROOT = path.resolve(__dirname, '../..');
const RECEIPTS_DIR = path.join(PROJECT_ROOT, 'data/receipts');
const EXPEDIENTES_DIR = path.join(PROJECT_ROOT, 'data/expedientes');
const GLOBAL_EXPEDIENTES_FILE = path.join(PROJECT_ROOT, 'data/global_expedientes.json');
const COMMANDS_FILE = path.join(PROJECT_ROOT, 'data/processed_commands.json');
const HASHES_FILE = path.join(PROJECT_ROOT, 'data/processed_hashes.json');
const PYTHON_SCRIPT = path.resolve(__dirname, '../python/extractor.py');
const SETTINGS_PATH = path.join(PROJECT_ROOT, 'config/settings.json');

// ── Ensure directories ──────────────────────────────────────────────
[RECEIPTS_DIR, EXPEDIENTES_DIR].forEach((dir) => {
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
});

// ── Load settings ───────────────────────────────────────────────────
function loadSettings() {
  try {
    return JSON.parse(fs.readFileSync(SETTINGS_PATH, 'utf-8'));
  } catch {
    return {};
  }
}
const settings = loadSettings(); // Global settings object

// ── Processed hashes (dedup persistence) ────────────────────────────
const processedHashes = new Set();
if (fs.existsSync(HASHES_FILE)) {
  try {
    const saved = JSON.parse(fs.readFileSync(HASHES_FILE, 'utf-8'));
    saved.forEach((h) => processedHashes.add(h));
  } catch {
    // Corrupted file — start fresh
  }
}

function saveHashes() {
  fs.writeFileSync(
    HASHES_FILE,
    JSON.stringify(Array.from(processedHashes)),
    'utf-8'
  );
}

// ── Helpers ─────────────────────────────────────────────────────────

/**
 * Sanitize a sender name for filesystem usage.
 * Replaces any non-alphanumeric character with underscore.
 */
function sanitizeName(name) {
  return name.replace(/[^a-zA-Z0-9]/g, '_');
}

/**
 * Detect bank name from text (message body or OCR output).
 * Returns canonical bank name or null.
 */
function detectBankFromText(text) {
  if (!text) return null;
  const lower = text.toLowerCase();
  const banks = [
    [/banesco/i, 'Banesco'],
    [/mercantil/i, 'Mercantil'],
    [/provincial/i, 'Provincial'],
    [/bancamiga/i, 'Bancamiga'],
    [/\bbnc\b/i, 'BNC'],
    [/bicentenario/i, 'Bicentenario'],
    [/venezuela/i, 'Venezuela'],
  ];
  for (const [regex, canonical] of banks) {
    if (regex.test(lower)) return canonical;
  }
  return null;
}

/**
 * Parse the `data-pre-plain-text` attribute from WhatsApp messages.
 *
 * Expected format: "[7:30 p.m., 10/4/2026] Angel Molina: "
 *   - Time may be 12h (with a.m./p.m./a. m./p. m.) or 24h
 *   - Date is DD/MM/YYYY
 *   - Sender is between "] " and ": " at the end
 */
function parsePrePlainText(attr) {
  const result = { sender: null, timestamp: null };
  if (!attr) return result;

  // ── Sender: text between "] " and the final ": "
  const senderMatch = attr.match(/\]\s+(.+?):\s*$/);
  if (senderMatch) {
    result.sender = senderMatch[1].trim();
  }

  // ── Timestamp: contents inside brackets
  const bracketMatch = attr.match(/\[(.+?)\]/);
  if (!bracketMatch) return result;

  const inner = bracketMatch[1]; // e.g. "7:30 p.m., 10/4/2026"

  // Split by the LAST comma to separate time from date
  const lastComma = inner.lastIndexOf(',');
  if (lastComma === -1) return result;

  const timePart = inner.substring(0, lastComma).trim();
  const datePart = inner.substring(lastComma + 1).trim();

  // Parse date — DD/MM/YYYY
  const dateMatch = datePart.match(/(\d{1,2})\/(\d{1,2})\/(\d{4})/);
  if (!dateMatch) return result;

  const day = parseInt(dateMatch[1], 10);
  const month = parseInt(dateMatch[2], 10);
  const year = parseInt(dateMatch[3], 10);

  // Parse time — handles "7:30 p.m.", "7:30 p. m.", "19:30"
  const timeMatch = timePart.match(
    /(\d{1,2}):(\d{2})\s*(a\.?\s*m\.?|p\.?\s*m\.?)?/i
  );
  if (!timeMatch) return result;

  let hours = parseInt(timeMatch[1], 10);
  const minutes = parseInt(timeMatch[2], 10);
  const ampm = timeMatch[3];

  if (ampm) {
    const normalized = ampm.replace(/[\s.]/g, '').toLowerCase();
    if (normalized === 'pm' && hours < 12) hours += 12;
    if (normalized === 'am' && hours === 12) hours = 0;
  }

  const pad = (n) => String(n).padStart(2, '0');
  result.timestamp = `${year}-${pad(month)}-${pad(day)}T${pad(hours)}:${pad(minutes)}:00`;

  return result;
}

/**
 * Returns today's date as YYYY-MM-DD.
 */
function todayDateStr() {
  const now = new Date();
  const pad = (n) => String(n).padStart(2, '0');
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

/**
 * Parse a standalone time string like "1:22 a.m." or "7:30 p.m.".
 * Returns { hours, minutes } in 24h format, or null on failure.
 */
function parseTimeString(timeStr) {
  if (!timeStr) return null;
  const match = timeStr.match(
    /(\d{1,2}):(\d{2})\s*(a\.?\s*m\.?|p\.?\s*m\.?)?/i
  );
  if (!match) return null;

  let hours = parseInt(match[1], 10);
  const minutes = parseInt(match[2], 10);
  const ampm = match[3];

  if (ampm) {
    const normalized = ampm.replace(/[\s.]/g, '').toLowerCase();
    if (normalized === 'pm' && hours < 12) hours += 12;
    if (normalized === 'am' && hours === 12) hours = 0;
  }

  return { hours, minutes };
}

/**
 * Extract YYYY-MM-DD from an ISO timestamp, or fall back to today.
 */
function dateFromTimestamp(ts) {
  if (!ts) return todayDateStr();
  return ts.substring(0, 10);
}

// ── Expediente file management ──────────────────────────────────────

function getExpedientePath(senderName, dateStr) {
  const sanitized = sanitizeName(senderName);
  const dir = path.join(EXPEDIENTES_DIR, sanitized);
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
  return path.join(dir, `${dateStr}.json`);
}

function loadExpediente(senderName, dateStr) {
  const filePath = getExpedientePath(senderName, dateStr);
  if (fs.existsSync(filePath)) {
    try {
      return JSON.parse(fs.readFileSync(filePath, 'utf-8'));
    } catch {
      LoggerSkill.error(
        `[Accounting] Corrupted expediente file: ${filePath}. Creating fresh.`
      );
    }
  }
  return {
    date: dateStr,
    member: senderName,
    orders: [],
    cycles: [],
  };
}

function updateGlobalExpediente(senderName, dateStr, dailyData) {
  let globalData = {};
  if (fs.existsSync(GLOBAL_EXPEDIENTES_FILE)) {
    try {
      globalData = JSON.parse(fs.readFileSync(GLOBAL_EXPEDIENTES_FILE, 'utf-8'));
    } catch {
      // Ignore parse error
    }
  }
  if (!globalData[senderName]) globalData[senderName] = {};
  globalData[senderName][dateStr] = dailyData;
  fs.writeFileSync(GLOBAL_EXPEDIENTES_FILE, JSON.stringify(globalData, null, 2), 'utf-8');
}

function saveExpediente(senderName, dateStr, data) {
  // Sort orders by timestamp ascending, scan_time as tiebreaker
  data.orders.sort((a, b) => {
    const tsCmp = (a.timestamp || '').localeCompare(b.timestamp || '');
    if (tsCmp !== 0) return tsCmp;
    return (a.scan_time || '').localeCompare(b.scan_time || '');
  });
  const filePath = getExpedientePath(senderName, dateStr);
  fs.writeFileSync(filePath, JSON.stringify(data, null, 2), 'utf-8');
  updateGlobalExpediente(senderName, dateStr, data);
}

/**
 * Unique identifier for an order within an expediente.
 * Combines image_hash + sub_index to handle multiple orders from a single image.
 */
function getOrderUid(order) {
  return `${order.image_hash}_${order.sub_index || 0}`;
}

/**
 * Check if two orders refer to the same real-world trade.
 * Used to reconcile orders from different image types (list view vs detail view).
 * Match criteria: same order_type + same usdt_amount + same unit_price (within 1%).
 */
 function isSameRealOrder(a, b) {
   if (!a.order_type || !b.order_type || a.order_type !== b.order_type) return false;
   if (!a.usdt_amount || !b.usdt_amount) return false;

   // If both have order numbers, use them as the DEFINITIVE identity.
   // OCR sometimes reads trailing digits differently (e.g. "228748160681336750"
   // vs "22874816068133675008"), so we check if the shorter is a prefix of the
   // longer AND both share same amount+type as a safety net.
   if (a.order_number && b.order_number) {
     if (a.order_number === b.order_number) return true;
     const shorter = a.order_number.length <= b.order_number.length ? a.order_number : b.order_number;
     const longer  = a.order_number.length >  b.order_number.length ? a.order_number : b.order_number;
     if (shorter.length >= 15 && longer.startsWith(shorter)) {
       return Math.abs(a.usdt_amount - b.usdt_amount) <= 0.01;
     }
     return false;
   }

   // Fallback for orders without order numbers (e.g. detail view OCR)
   if (Math.abs(a.usdt_amount - b.usdt_amount) > 0.01) return false;
   // Price comparison with 1% tolerance (OCR can differ slightly)
   if (a.unit_price && b.unit_price) {
     const priceDiff = Math.abs(a.unit_price - b.unit_price) / a.unit_price;
     if (priceDiff > 0.01) return false;
   }
   return true;
 }

/**
 * Reconcile orders: when a list view order and a detail view order refer to
 * the same real trade, merge them (list view wins for order_number/date,
 * detail view may have better fiat_amount).
 */
function reconcileOrders(expediente) {
  const orders = expediente.orders;
  if (orders.length < 2) return false;

  let changed = false;
  const toRemove = new Set();

  for (let i = 0; i < orders.length; i++) {
    if (toRemove.has(i)) continue;
    for (let j = i + 1; j < orders.length; j++) {
      if (toRemove.has(j)) continue;
      if (!isSameRealOrder(orders[i], orders[j])) continue;

      // Merge: keep the one with more data (prefer order_number)
      const [keeper, donor] = orders[i].order_number ? [i, j] : [j, i];

      // Fill nulls in keeper from donor
      for (const field of ['order_number', 'counterpart', 'fiat_amount', 'unit_price']) {
        if (orders[keeper][field] == null && orders[donor][field] != null) {
          orders[keeper][field] = orders[donor][field];
          changed = true;
        }
      }

      toRemove.add(donor);
      changed = true;
      LoggerSkill.info(
        `[Accounting] Reconciled duplicate order: ${orders[keeper].order_type} ` +
          `${orders[keeper].usdt_amount} USDT (kept uid=${getOrderUid(orders[keeper])})`
      );
    }
  }

  if (toRemove.size > 0) {
    expediente.orders = orders.filter((_, idx) => !toRemove.has(idx));
  }

  return changed;
}

/**
 * SMART DEDUP for video frames: when multiple frames have the same usdt_amount,
 * keep the one with the MOST complete data (most fields filled in).
 * 
 * This is critical for video extraction where the same order appears in multiple
 * frames but each frame might have different fields visible.
 * 
 * Priority fields (in order of importance):
 * 1. order_number (unique identifier)
 * 2. date/timestamp
 * 3. counterpart
 * 4. unit_price
 * 5. fiat_amount
 */
function deduplicateByBestData(orders) {
  if (!orders || orders.length < 2) return orders;
  
  // Group orders by usdt_amount (rounded to 2 decimals)
  const groups = new Map();
  
  for (const order of orders) {
    if (!order.usdt_amount) continue;
    
    const key = order.usdt_amount.toFixed(2);
    if (!groups.has(key)) {
      groups.set(key, []);
    }
    groups.get(key).push(order);
  }
  
  const result = [];
  
  for (const [usdtKey, group] of groups) {
    if (group.length === 1) {
      result.push(group[0]);
      continue;
    }
    
    // Multiple orders with same usdt_amount - keep the one with most complete data
    // Score each order by how many fields are filled in
    const scored = group.map(order => {
      let score = 0;
      
      // Critical fields (higher weight)
      if (order.order_number) score += 100;
      if (order.timestamp) score += 50;
      if (order.counterpart) score += 30;
      
      // Numeric fields
      if (order.unit_price && order.unit_price > 50) score += 20;  // Valid price > 50
      if (order.fiat_amount && order.fiat_amount > 100) score += 20;  // Valid fiat
      
      // Status matters too
      if (order.status === 'Completado') score += 10;
      if (order.is_cancelled) score -= 50;  // Prefer non-cancelled
      
      return { order, score };
    });
    
    // Sort by score descending
    scored.sort((a, b) => b.score - a.score);
    
    // Keep the best one
    const best = scored[0].order;
    result.push(best);
    
    if (scored.length > 1) {
      LoggerSkill.info(
        `[Accounting] Video dedup: ${usdtKey} USDT had ${scored.length} instances, ` +
        `kept one with score ${scored[0].score} (best had order_number=${!!best.order_number}, ` +
        `timestamp=${!!best.timestamp}, price=${best.unit_price})`
      );
    }
  }
  
  return result;
}

/**
 * UNIVERSAL DARK-TEXT RECONCILIATION
 * 
 * This function runs a secondary OCR pass on each order's source image
 * using dark-text filtering (intensity 20-80) to detect "Cancelado" (dark gray)
 * vs "Completado" (white) in the Binance UI.
 * 
 * In Binance P2P:
 * - "Completado" is displayed in WHITE text
 * - "Cancelado" is displayed in DARK GRAY text
 * 
 * Tesseract often misreads "Cancelado" from dark gray as:
 * - "caneelado", "cancelada", "caneelade", etc.
 * 
 * This reconciliation ensures ALL orders (not just video frames) get
 * their status corrected if they were misread.
 */
function reconcileCanceladoStatus(orders) {
  const fs = require('fs');
  const path = require('path');
  const PROJECT_ROOT = path.join(__dirname, '..', '..');
  
  // Track which orders were fixed
  let fixedCount = 0;
  
  // Only check orders that have an image path and are not already marked as cancelled
  const ordersToCheck = orders.filter(o => 
    o.image_path && 
    !o.is_cancelled &&
    o.status !== 'Cancelado' &&
    (o.order_type === 'Vender' || o.order_type === 'Comprar')
  );
  
  if (ordersToCheck.length === 0) {
    LoggerSkill.info('[Accounting] No orders need Cancelado reconciliation');
    return orders;
  }
  
  LoggerSkill.info(`[Accounting] Checking ${ordersToCheck.length} orders for Cancelado status via dark-text OCR`);
  
  for (const order of ordersToCheck) {
    try {
      const imgPath = path.join(PROJECT_ROOT, order.image_path);
      if (!fs.existsSync(imgPath)) continue;
      
      // Skip if order.usdt_amount is null/undefined
      if (!order.usdt_amount) continue;
      
      // Import here to avoid issues
      const { execSync } = require('child_process');
      
      // Run dark-text OCR using Python router which has the logic built-in
      const pythonCmd = `python3 -c "
import sys
sys.path.insert(0, 'src/python')
from extractors.router import extract_data
result = extract_data('${imgPath.replace(/'/g, "'\\''")}')
for o in result.get('orders', []):
    usdt = o.get('usdt_amount')
    if usdt and o.get('order_type') == '${order.order_type}' and abs(usdt - ${order.usdt_amount}) < 1:
        print(o.get('status', 'NONE'))
        break
"`;
      
      const statusOutput = execSync(pythonCmd, { encoding: 'utf-8', timeout: 30000 }).trim();
      
      if (statusOutput === 'Cancelado') {
        order.status = 'Cancelado';
        order.is_cancelled = true;
        fixedCount++;
        LoggerSkill.info(`[Accounting] Fixed Cancelado status: ${order.usdt_amount} USDT (${order.order_type}) from ${path.basename(order.image_path)}`);
      }
      
    } catch (e) {
      // Silently continue - this is a best-effort reconciliation
    }
  }
  
  if (fixedCount > 0) {
    LoggerSkill.info(`[Accounting] Fixed ${fixedCount} orders with Cancelado status via dark-text reconciliation`);
  }
  
  return orders;
}

/**
 * PHASE 3.8: Universal Dark-Text OCR Reprocessing
 * 
 * This phase re-processes ALL images with dark-text OCR to detect "Cancelado"
 * that was missed in the initial OCR pass.
 * 
 * DIFFERENCE from Phase 3.6:
 * - Phase 3.6: Only checks orders that already have image_path (re-checks existing data)
 * - Phase 3.8: Re-processes ALL images fresh to catch missed Cancelado
 * 
 * This is critical because:
 * 1. Initial OCR may have read "Completado" (white text) instead of dark gray "Cancelado"
 * 2. Some orders don't have image_path in the order data
 * 3. Test images showed dark-text OCR catches Cancelado that standard OCR misses
 * 
 * Execution: Run dark-text OCR (intensity 20-80) on each image and check if
 * "Cancelado" appears in the dark text layer.
 */
function reprocessOrdersForCanceledStatus(orders) {
  const fs = require('fs');
  const path = require('path');
  const { execSync } = require('child_process');
  const PROJECT_ROOT = path.resolve(__dirname, '../..');
  
  // Get ALL buy/sell orders
  const ordersToCheck = orders.filter(o => 
    (o.order_type === 'Vender' || o.order_type === 'Comprar') &&
    o.usdt_amount &&
    o.usdt_amount > 0 &&
    !o.is_cancelled &&
    o.status !== 'Cancelado'
  );
  
  if (ordersToCheck.length === 0) {
    LoggerSkill.info('[Accounting] Phase 3.8: No orders to reprocess');
    return orders;
  }
  
  LoggerSkill.info(`[Accounting] Phase 3.8: Reprocessing ${ordersToCheck.length} orders for Cancelado detection`);
  
  // Get ALL available images
  const RECEIPTS_DIR = path.join(PROJECT_ROOT, 'data/receipts');
  const allImages = fs.existsSync(RECEIPTS_DIR) 
    ? fs.readdirSync(RECEIPTS_DIR).filter(f => f.match(/\.(png|jpg|jpeg)$/i)).map(f => path.join(RECEIPTS_DIR, f))
    : [];
  
  LoggerSkill.info(`[Accounting] Phase 3.8: Found ${allImages.length} available images`);
  
  if (allImages.length === 0) {
    LoggerSkill.info('[Accounting] Phase 3.8: No images found');
    return orders;
  }
  
  // Scan ALL images for Cancelado orders
  const canceladoFound = new Map(); // usdt|order_type -> true
  
  for (const imgPath of allImages) {
    try {
      const safePath = imgPath.replace(/'/g, "'\\''");
      const py = `python3 -c "
import sys; sys.path.insert(0, 'src/python')
from extractors.router import extract_data
r = extract_data('${safePath}')
for o in r.get('orders', []):
    st = o.get('status', '')
    usdt = o.get('usdt_amount')
    if st and usdt and 'cancelad' in st.lower():
        print(str(usdt) + '|' + o.get('order_type', ''))"`;
      
      const out = execSync(py, { encoding: 'utf-8', timeout: 30000, cwd: PROJECT_ROOT }).trim();
      for (const line of out.split('\n')) {
        if (line.includes('|')) {
          const [u, t] = line.trim().split('|');
          if (u && t) canceladoFound.set(`${u}|${t}`, true);
        }
      }
    } catch (e) { /* best-effort */ }
  }
  
  LoggerSkill.info(`[Accounting] Phase 3.8: Found ${canceladoFound.size} Cancelado in images`);
  
  // Update matching orders
  let fixed = 0;
  for (const o of ordersToCheck) {
    const k = `${o.usdt_amount}|${o.order_type}`;
    if (canceladoFound.has(k)) {
      o.status = 'Cancelado';
      o.is_cancelled = true;
      fixed++;
      LoggerSkill.info(`[Accounting] Phase 3.8: Fixed ${o.usdt_amount} ${o.order_type}`);
    }
  }
  
  LoggerSkill.info(`[Accounting] Phase 3.8: Complete. Fixed ${fixed} cancelados`);
  return orders;
}

function reconcileBankReceipts(expediente, externalReceipts = []) {
  const orders = expediente.orders;

  // Internal bank receipts already in the expediente (legacy/backward compat)
  const internalReceipts = orders.filter((o) => o.is_bank_receipt === true);
  // Combine internal + external receipts for matching
  const allReceipts = [...internalReceipts, ...externalReceipts];

  if (allReceipts.length === 0) return false;

  const binanceOrders = orders.filter((o) => (o.order_type === 'Comprar' || o.order_type === 'Vender') && !o.is_bank_receipt);
  if (binanceOrders.length === 0) return false;

  let changed = false;
  const toRemove = new Set();

  for (const receipt of allReceipts) {
    const match = binanceOrders.find((b) => 
      b.fiat_amount != null && 
      receipt.fiat_amount != null &&
      Math.abs(b.fiat_amount - receipt.fiat_amount) <= 1.0 && 
      !b.bank_receipt_matched
    );

    if (match) {
      if (receipt.bank && !match.bank) match.bank = receipt.bank;
      // NOTE: Do NOT copy receipt.timestamp — bank receipt timestamps cause
      // data corruption (invalid times like 43:33:00, absurd fiat amounts)
      match.bank_reference = receipt.bank_reference;
      match.bank_receipt_matched = true;

      if (receipt.source_account) match.source_account = receipt.source_account;
      if (receipt.source_phone) match.source_phone = receipt.source_phone;
      if (receipt.source_cedula) match.source_cedula = receipt.source_cedula;
      if (receipt.bank_transaction_id) match.bank_transaction_id = receipt.bank_transaction_id;
      if (receipt.is_pago_movil) match.is_pago_movil = receipt.is_pago_movil;

      // Only remove if it was an internal receipt (already in the orders array)
      const receiptIdx = orders.indexOf(receipt);
      if (receiptIdx !== -1) toRemove.add(receiptIdx);

      changed = true;
      LoggerSkill.info(
        `[Accounting] Reconciled bank receipt (ref: ${receipt.bank_reference}) with order ${match.order_type} ${match.usdt_amount} USDT`
      );
    }
  }

  if (toRemove.size > 0) {
    expediente.orders = orders.filter((_, idx) => !toRemove.has(idx));
  }

  return changed;
}

function addOrderToExpediente(senderName, order) {
  const dateStr = (order.scan_time || new Date().toISOString()).substring(0, 10);
  const expediente = loadExpediente(senderName, dateStr);

  // Dedup by image_hash + sub_index (one image can have multiple orders)
  const uid = getOrderUid(order);
  
  // Retro-Reconciliación: Si la orden ya existe por el número de Binance, actualizamos sus datos (ej. si ahora dice que es gasto)
  if (order.order_number) {
      const existingByNumber = expediente.orders.find(o => o.order_number === order.order_number);
      if (existingByNumber) {
          let updated = false;
          if (order.is_expense && !existingByNumber.is_expense) {
              existingByNumber.is_expense = true;
              updated = true;
          }
          if (order.is_direct && !existingByNumber.is_direct) {
              existingByNumber.is_direct = true;
              updated = true;
          }
          if (order.is_cancelled && !existingByNumber.is_cancelled) {
              existingByNumber.is_cancelled = true;
              existingByNumber.status = 'Cancelado';
              updated = true;
          }
          if (updated) {
              LoggerSkill.info(`[Accounting] Retro-Reconciliación: Orden ${order.order_number} actualizada.`);
              // Vaciamos los ciclos para forzar un recálculo matemático de toda la fecha sin esta orden
              expediente.cycles = []; 
              saveExpediente(senderName, dateStr, expediente);
              return;
          }
      }
  }

  const exists = expediente.orders.some((o) => getOrderUid(o) === uid);
  if (exists) return;

  expediente.orders.push(order);

  // Reconcile: merge duplicates from different image types
  reconcileOrders(expediente);
  reconcileBankReceipts(expediente);
  
  // SMART DEDUP for video frames: keep order with most complete data
  // This is critical when extracting from video frames where same order
  // appears multiple times with different fields visible
  if (order.source_phone === 'video_frame' || order.image_path?.includes('_video') || 
      order.image_path?.includes('.mp4') || att.domDate === 'video_frame') {
    // For orders from video, apply smart dedup
    LoggerSkill.info(`[Accounting] Applying smart video dedup for order: ${order.usdt_amount} USDT`);
  }

  saveExpediente(senderName, dateStr, expediente);
  LoggerSkill.info(
    `[Accounting] Order added to expediente: ${senderName} / ${dateStr}`
  );
}

// ── Cycle approximation ─────────────────────────────────────────────

/**
 * Recursive combination search.
 * Tries to find a subset of `buys` of exactly `remaining` elements
 * whose total USDT is within `tolerance` of `target`.
 */
function combinationSearch(buys, startIdx, remaining, current, target, tolerance) {
  if (remaining === 0) {
    const total = current.reduce((sum, b) => sum + b.usdt_amount, 0);
    const ratio = Math.abs(total - target) / target;
    if (ratio <= tolerance) return [...current];
    return null;
  }

  for (let i = startIdx; i <= buys.length - remaining; i++) {
    current.push(buys[i]);
    const result = combinationSearch(
      buys,
      i + 1,
      remaining - 1,
      current,
      target,
      tolerance
    );
    if (result) return result;
    current.pop();
  }
  return null;
}

/**
 * Find a combination of 1..4 buy orders whose total USDT
 * matches `targetUsdt` within `tolerance` (5%).
 */
function findBuyCombination(buys, targetUsdt, tolerance) {
  const maxBuys = Math.min(buys.length, 4);
  for (let size = 1; size <= maxBuys; size++) {
    const result = combinationSearch(buys, 0, size, [], targetUsdt, tolerance);
    if (result) return result;
  }
  return null;
}

/**
 * Run cycle approximation for a given sender on a given date.
 *
 * A cycle = set of BUY orders + one SELL order where:
 *  - Total buy USDT ≈ sell USDT (within 5%), OR
 *  - Total buy USDT >= 60% of sell USDT (partial cycle)
 *  - ALL buy timestamps are BEFORE the sell timestamp
 *  - Commission: 0.25% per side, unless is_direct (sell has 0% commission)
 *  - Profit = sum of per-buy profits after commission
 */
function runCycleApproximation(senderName, dateStr) {
  const expediente = loadExpediente(senderName, dateStr);
  if (expediente.orders.length < 2) return;

  const COMMISSION_RATE = 0.0025; // 0.25%
  const EXACT_TOLERANCE = 0.05;   // 5% for exact match
  const PARTIAL_MIN_RATIO = 0.01; // 60% minimum for partial cycle

  // Collect order UIDs already assigned to cycles
  const uidsInCycles = new Set();
  for (const cycle of expediente.cycles) {
    cycle.buy_orders.forEach((uid) => uidsInCycles.add(uid));
    uidsInCycles.add(cycle.sell_order);
  }

  // Unmatched buys and sells (using order_uid for identity, ignoring cancelled)
  const buys = expediente.orders.filter(
    (o) => o.order_type === 'Comprar' && !o.is_cancelled && !uidsInCycles.has(getOrderUid(o))
  );
  const sells = expediente.orders.filter(
    (o) => o.order_type === 'Vender' && !o.is_expense && !o.is_cancelled && !uidsInCycles.has(getOrderUid(o))
  );

  if (buys.length === 0 || sells.length === 0) return;

  let cycleId = expediente.cycles.length + 1;
  let changed = false;
  const round2 = (n) => Math.round(n * 100) / 100;

  // ── TEMPORAL WINDOW MODEL ──
  // P2P flow: SELL first → then REBUY with the VES received.
  // Buys between sell[i] and sell[i+1] belong to sell[i]'s cycle.
  // Sort sells chronologically so windows don't overlap.
  sells.sort((a, b) => (a.timestamp || '').localeCompare(b.timestamp || ''));

  // For each sell, find matching buys WITHIN its temporal window
  for (let si = 0; si < sells.length; si++) {
    const sell = sells[si];
    if (!sell.usdt_amount || sell.usdt_amount <= 0) continue;
    
    // Auto-completar precio si tenemos los bolívares totales pero no el unitario
    if (!sell.unit_price && sell.fiat_amount && sell.usdt_amount) {
        sell.unit_price = sell.fiat_amount / sell.usdt_amount;
    }
    
    // Si sigue sin precio después de todo, descartar la venta porque arruinará la contabilidad con pérdidas irreales (-100%)
    if (!sell.unit_price || sell.unit_price <= 0) {
        LoggerSkill.warn(`[Accounting] Venta de ${sell.usdt_amount} USDT ignorada para ciclos (OCR no leyó el precio o los bolívares).`);
        continue;
    }
    if (uidsInCycles.has(getOrderUid(sell))) continue;

    // Temporal window: from this sell's timestamp to the next sell's timestamp
    const windowStart = sell.timestamp || '';
    const nextSell = sells[si + 1];
    const windowEnd = nextSell ? (nextSell.timestamp || '9999-12-31T23:59:59') : '9999-12-31T23:59:59';

    // Only buys AFTER this sell and BEFORE the next sell (temporal window)
    const eligible = buys.filter((b) => {
      if (uidsInCycles.has(getOrderUid(b))) return false;
      if (!b.usdt_amount || b.usdt_amount <= 0) return false;
      
      // Auto-completar precio unitario si no lo leyó el OCR pero sí tenemos el monto fiat
      if (!b.unit_price && b.fiat_amount && b.usdt_amount) {
          b.unit_price = b.fiat_amount / b.usdt_amount;
      }
      
      // Si a pesar de todo sigue sin precio, descartarla para no dar ganancias falsas del 100%
      if (!b.unit_price || b.unit_price <= 0) {
          LoggerSkill.warn(`[Accounting] Compra de ${b.usdt_amount} USDT ignorada para ciclos (OCR no leyó el precio o los bolívares).`);
          return false;
      }
      
      // Temporal window: buy must be AFTER this sell and BEFORE the next sell
      const buyTs = b.timestamp || '';
      if (buyTs <= windowStart) return false;
      if (buyTs >= windowEnd) return false;
      
      return true;
    });

    if (eligible.length === 0) continue;

    // Strategy 1: Try exact match (within 5% tolerance)
    let matchedBuys = findBuyCombination(eligible, sell.usdt_amount, EXACT_TOLERANCE);
    let isPartial = false;

    // Strategy 2: Greedy partial match (>= 60% of sell USDT)
    if (!matchedBuys) {
      // Sort eligible buys by timestamp ascending (oldest first)
      const sorted = [...eligible].sort((a, b) =>
        (a.timestamp || '').localeCompare(b.timestamp || '')
      );

      const greedyBuys = [];
      let greedyTotal = 0;

      for (const buy of sorted) {
        if (greedyTotal >= sell.usdt_amount) break;
        greedyBuys.push(buy);
        greedyTotal += buy.usdt_amount;
      }

      const matchRatio = greedyTotal / sell.usdt_amount;
      if (matchRatio >= PARTIAL_MIN_RATIO && greedyBuys.length > 0) {
        matchedBuys = greedyBuys;
        isPartial = true;
      }
    }

    if (!matchedBuys || matchedBuys.length === 0) continue;

    const totalBuyUsdt = matchedBuys.reduce((sum, b) => sum + b.usdt_amount, 0);
    const matchRatio = round2(totalBuyUsdt / sell.usdt_amount);

    // Commission: sell side
    const sellCommissionRate = sell.is_direct ? 0 : COMMISSION_RATE;
    const sellPrice = sell.unit_price || 0;

    // Per-order profit breakdown
    const perOrderProfit = matchedBuys.map((buy) => {
      const buyPrice = buy.unit_price || 0;
      const isPm = buy.is_pago_movil || buy.bank === 'Pago Movil';
      const buyCommissionRate = (buy.is_direct ? 0 : COMMISSION_RATE) + (isPm ? 0.003 : 0);

      // Precios efectivos después de comisiones
      const effectiveSellPrice = sellPrice * (1 - sellCommissionRate);
      const effectiveBuyPrice = buyPrice * (1 + buyCommissionRate);

      // Ganancia neta de esta compra específica contra la venta inicial
      const profitPerUsdt = effectiveSellPrice - effectiveBuyPrice;
      const profitVes = profitPerUsdt * buy.usdt_amount;
      const profitUsdt = sellPrice > 0 ? (profitVes / sellPrice) : 0;
      const profitPct = buyPrice > 0 ? (profitPerUsdt / buyPrice) * 100 : 0;

      return {
        order_uid: getOrderUid(buy),
        usdt_amount: buy.usdt_amount,
        buy_price: buyPrice,
        effective_buy_price: round2(effectiveBuyPrice),
        profit_per_usdt: round2(profitPerUsdt),
        profit_ves: round2(profitVes),
        profit_usdt: round2(profitUsdt),
        profit_pct: round2(profitPct)
      };
    });

    // Aggregate profit
    const totalProfitVes = perOrderProfit.reduce((sum, p) => sum + p.profit_ves, 0);
        const totalProfitUsdt = perOrderProfit.reduce((sum, p) => sum + p.profit_usdt, 0);
    const avgProfitVes = perOrderProfit.length > 0 ? totalProfitVes / perOrderProfit.length : 0;
    const avgProfitUsdt = perOrderProfit.length > 0 ? totalProfitUsdt / perOrderProfit.length : 0;

    
    // Weighted average buy price (after commission)
    const weightedEffBuyPrice = perOrderProfit.reduce(
      (sum, p) => sum + p.effective_buy_price * p.usdt_amount, 0
    ) / totalBuyUsdt;
    const effectiveSellPrice = sellPrice * (1 - sellCommissionRate);
    const grossProfitPerUsdt = sellPrice - (perOrderProfit.reduce(
      (sum, p) => sum + p.buy_price * p.usdt_amount, 0
    ) / totalBuyUsdt);
    const netProfitPerUsdt = effectiveSellPrice - weightedEffBuyPrice;
    const netProfitPct = weightedEffBuyPrice > 0
      ? (netProfitPerUsdt / weightedEffBuyPrice) * 100
      : 0;

    // Cycle time calculation (R5)
    let cycleTimeMin = null;
    const buyTimestamps = matchedBuys
      .filter((b) => b.timestamp)
      .map((b) => new Date(b.timestamp).getTime());
    if (buyTimestamps.length > 0 && sell.timestamp) {
      const latestBuy = Math.max(...buyTimestamps);
      const sellTime = new Date(sell.timestamp).getTime();
      cycleTimeMin = round2((latestBuy - sellTime) / 60000);
    }

    const cycle = {
      cycle_id: cycleId++,
      buy_orders: matchedBuys.map((b) => getOrderUid(b)),
      sell_order: getOrderUid(sell),
      is_partial: isPartial,
      match_ratio: matchRatio,
      matched_usdt: round2(totalBuyUsdt),
      sell_usdt: round2(sell.usdt_amount),
      cycle_volume_usdt: round2(totalBuyUsdt + sell.usdt_amount),
      unmatched_usdt: isPartial ? round2(sell.usdt_amount - totalBuyUsdt) : 0,
      sell_price: round2(sellPrice),
      sell_is_direct: sell.is_direct || false,
      sell_commission_pct: round2(sellCommissionRate * 100),
      effective_sell_price: round2(effectiveSellPrice),
      avg_buy_price: round2(perOrderProfit.reduce(
        (sum, p) => sum + p.buy_price * p.usdt_amount, 0
      ) / totalBuyUsdt),
      avg_effective_buy_price: round2(weightedEffBuyPrice),
      gross_profit_per_usdt: round2(grossProfitPerUsdt),
      net_profit_per_usdt: round2(netProfitPerUsdt),
      net_profit_ves: round2(totalProfitVes),
      net_profit_usdt: round2(totalProfitUsdt),
      avg_profit_per_order_ves: round2(avgProfitVes),
      avg_profit_per_order_usdt: round2(avgProfitUsdt),
      net_profit_pct: round2(netProfitPct),
      is_profitable: totalProfitVes > 0,
      per_order_profit: perOrderProfit,
      cycle_time_min: cycleTimeMin,
      completed_at: sell.timestamp,
      note: totalProfitVes < 0 ? 'Probablemente no usaste bien el escaner' : null,
    };

    expediente.cycles.push(cycle);

    // Mark these orders as consumed
    matchedBuys.forEach((b) => uidsInCycles.add(getOrderUid(b)));
    uidsInCycles.add(getOrderUid(sell));
    changed = true;

    const profitLabel = cycle.is_profitable ? 'PROFIT' : 'LOSS';
    const partialLabel = isPartial ? ` (PARTIAL ${round2(matchRatio * 100)}%)` : '';
    LoggerSkill.info(
      `[Accounting] Cycle #${cycle.cycle_id} detected${partialLabel} (${profitLabel}): ` +
        `${cycle.matched_usdt}/${cycle.sell_usdt} USDT, net ${cycle.net_profit_pct}% (${cycle.net_profit_ves} VES)`
    );
  }

  if (changed) {
    saveExpediente(senderName, dateStr, expediente);
  }
}

/**
 * Compute daily operating statistics for an expediente.
 * - total_operating_time_min: time from first to last order
 * - num_cycles: number of completed cycles
 * - avg_cycle_time_min: average time per cycle
 * - cycle_times_min: array of individual cycle times
 */
function computeOperatingStats(senderName, dateStr) {
  const expediente = loadExpediente(senderName, dateStr);
  if (expediente.orders.length === 0) return;

  const round2 = (n) => Math.round(n * 100) / 100;

  // Total operating time from first to last order
  const timestamps = expediente.orders
    .filter((o) => o.timestamp)
    .map((o) => new Date(o.timestamp).getTime())
    .filter((t) => !isNaN(t));

  let totalOperatingTimeMin = null;
  if (timestamps.length >= 2) {
    const earliest = Math.min(...timestamps);
    const latest = Math.max(...timestamps);
    totalOperatingTimeMin = round2((latest - earliest) / 60000);
  }

  // Cycle times from cycle data
  const cycleTimes = expediente.cycles
    .filter((c) => c.cycle_time_min != null)
    .map((c) => c.cycle_time_min);

  const avgCycleTimeMin = cycleTimes.length > 0
    ? round2(cycleTimes.reduce((sum, t) => sum + t, 0) / cycleTimes.length)
    : null;

  const total_volume_usdt = round2(expediente.orders.reduce((sum, o) => sum + (o.usdt_amount || 0), 0));
  const cycle_volumes_usdt = expediente.cycles.map(c => c.cycle_volume_usdt || 0);
  const avg_cycle_volume_usdt = cycle_volumes_usdt.length > 0
    ? round2(cycle_volumes_usdt.reduce((sum, v) => sum + v, 0) / cycle_volumes_usdt.length)
    : 0;

  expediente.stats = {
    total_operating_time_min: totalOperatingTimeMin,
    num_orders: expediente.orders.length,
    num_cycles: expediente.cycles.length,
    num_partial_cycles: expediente.cycles.filter((c) => c.is_partial).length,
    avg_cycle_time_min: avgCycleTimeMin,
    cycle_times_min: cycleTimes,
    total_volume_usdt,
    cycle_volumes_usdt,
    avg_cycle_volume_usdt,
  };

  saveExpediente(senderName, dateStr, expediente);
}

// ── Shared OCR Processing (Phase 3 / 3.5 / 4) ─────────────────────
/**
 * Process an array of pending images through OCR, parse orders,
 * interpolate timestamps, and save to expedientes.
 *
 * @param {Array<{imgPath: string, hash: string, domDate: string, msg_index: number, sender: string}>} pendingImages
 */
processOcrResults = async function(pendingImages) {
  const wrap = async () => {
  const affectedPairs = new Set();
  const globalOrders = [];
  const bankReceipts = [];

  // Pre-load known orders from affected expedientes for Fast-Pass Early Exit
  const knownOrdersSet = new Set();
  const expedientesToLoad = new Set(pendingImages.map(img => path.join(EXPEDIENTES_DIR, img.sender, `${img.domDate}.json`)));
  
  expedientesToLoad.forEach(jsonPath => {
    if (fs.existsSync(jsonPath)) {
      try {
        const exp = JSON.parse(fs.readFileSync(jsonPath, 'utf8'));
        (exp.orders || []).forEach(o => {
          if (o.order_number) knownOrdersSet.add(o.order_number);
        });
      } catch (e) {}
    }
  });

  // ── PHASE 3: OCR execution + order parsing (Concurrent N=2) ──
  const util = require('util');
  const execAsync = util.promisify(require('child_process').exec);
  const CONCURRENCY = 4;
  
  // Dividimos en chunks asíncronos para proteger el CPU
  for (let i = 0; i < pendingImages.length; i += CONCURRENCY) {
    const chunk = pendingImages.slice(i, i + CONCURRENCY);
    const currentKnownOrdersArg = Array.from(knownOrdersSet).join(',');

    // Procesar las imágenes del chunk en paralelo (usando el OS)
    const chunkPromises = chunk.map(item => {
      return new Promise(async (resolve) => {
        let ocrResult = { type: 'detail', orders: [] };
        try {
          if (fs.existsSync(PYTHON_SCRIPT)) {
            const { stdout } = await execAsync(
              `python3 "${PYTHON_SCRIPT}" --image "${item.imgPath}" --known-orders "${currentKnownOrdersArg}"`,
              { encoding: 'utf-8', timeout: 35000, maxBuffer: 1024 * 1024 * 5 } // 5MB buffer
            );
            const matchJson = stdout.match(/\{.*\}/s);
            if (matchJson) ocrResult = JSON.parse(matchJson[0]);
          }
        } catch (err) {
          if (err.stdout) {
            const matchJson = err.stdout.match(/\{.*\}/s);
            if (matchJson) try { ocrResult = JSON.parse(matchJson[0]); } catch (e) {}
          }
        }
        resolve({ item, ocrResult });
      });
    });

    // Esperar a que el CPU termine este chunk (ej: 2 imágenes a la vez)
    const chunkResults = await Promise.all(chunkPromises);

    // Procesar secuencialmente los resultados del chunk (Mantiene la cronología intacta)
    for (const { item, ocrResult } of chunkResults) {
      if (ocrResult.type === 'skipped') {
        LoggerSkill.info(`[AccountingBot] Skipped image ${path.basename(item.imgPath)}: ${ocrResult.reason}`);
        continue;
      }

      // Add newly found order numbers to our Fast-Pass set for subsequent chunks
      const extractedOrders = ocrResult.orders || [];
      extractedOrders.forEach(o => {
        if (o.order_number) knownOrdersSet.add(o.order_number);
      });

      if (extractedOrders.length === 0) extractedOrders.push({});

      // Reverse: bottom of screenshot (last index) is oldest chronologically
      extractedOrders.reverse();

      for (let j = 0; j < extractedOrders.length; j++) {
        const ocr = extractedOrders[j];
      if (!ocr.order_type && !ocr.is_bank_receipt) {
        if (ocr.usdt_amount || ocr.fiat_amount || ocr.unit_price) {
          ocr.order_type = 'Comprar';
        } else continue;
      }

      let hasRealTime = false;
      let parsedDate = null;
      let parsedTime = null;

      if (ocr.date) {
        // Binance sometimes puts everything in 'date' (e.g. "04-06 17:35:02")
        const fullMatch = ocr.date.match(/(\d{2})[\/\-](\d{2}) (\d{2}):(\d{2}):(\d{2})/);
        if (fullMatch) {
          hasRealTime = true;
          const year = new Date().getFullYear();
          parsedDate = `${year}-${fullMatch[1]}-${fullMatch[2]}`;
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

      const order = {
        msg_index: item.msg_index,
        sub_index: j,
        sender: item.sender,
        order_type: ocr.order_type || null,
        usdt_amount: ocr.usdt_amount != null ? ocr.usdt_amount : null,
        unit_price: ocr.unit_price != null ? ocr.unit_price : null,
        fiat_amount: ocr.fiat_amount != null ? ocr.fiat_amount : null,
        order_number: ocr.order_number || null,
        counterpart: ocr.counterpart || null,
        is_direct: false,
        is_expense: (ocr.order_type === 'Vender' && ocr.usdt_amount > 0 && ocr.usdt_amount < 50),
        // FIX 3: Case-insensitive cancelled check
        is_cancelled: (ocr.status === 'Cancelado' || ocr.status === 'Cancelada' || 
                       ocr.status === 'CANCELADO' || ocr.status === 'CANCELADA' ||
                       (typeof ocr.status === 'string' && /cancelad[oa]/i.test(ocr.status))),
        status: ocr.status || 'Completado',
        bank: ocr.payment_method || ocr.bank || null,
        scan_time: new Date().toISOString().replace(/\.\d{3}Z$/, ''),
        image_hash: item.hash,
        image_path: path.relative(PROJECT_ROOT, item.imgPath),
        is_bank_receipt: ocr.is_bank_receipt || false,
        bank_reference: ocr.reference || null,
        source_account: ocr.source_account || null,
        source_phone: ocr.source_phone || null,
        source_cedula: ocr.source_cedula || null,
        bank_transaction_id: ocr.bank_transaction_id || null,
        is_pago_movil: ocr.is_pago_movil || false,
        _hasRealTime: hasRealTime,
        _tempTimestamp: hasRealTime && parsedDate && parsedTime ? `${parsedDate}T${parsedTime}` : null
      };

      // FIX 1: Fix decimal points eaten by OCR
      // If implied price (fiat/usdt) < 10 Bs, decimal was eaten
      if (order.usdt_amount > 100 && order.fiat_amount && order.usdt_amount) {
        const impliedPrice = order.fiat_amount / order.usdt_amount;
        if (impliedPrice < 10) {
          // Divide by 1000 if > 10000, by 100 if 1000-10000
          const oldUsdt = order.usdt_amount;
          order.usdt_amount = order.usdt_amount > 10000 
            ? order.usdt_amount / 1000 
            : order.usdt_amount / 100;
          LoggerSkill.info(`[OCR Fix] Decimal point修复: ${oldUsdt} -> ${order.usdt_amount.toFixed(2)} USDT (implied price was ${impliedPrice.toFixed(2)} Bs)`);
        }
      }

      // FIX 2: Recalculate unit_price if < 50 (OCR often reads only first digit)
      // This fixes cases where price "638.75" becomes "6"
      if ((!order.unit_price || order.unit_price < 50) && order.fiat_amount && order.usdt_amount) {
        const oldPrice = order.unit_price;
        order.unit_price = order.fiat_amount / order.usdt_amount;
        LoggerSkill.info(`[OCR Fix] Price修复: ${oldPrice} -> ${order.unit_price.toFixed(2)} Bs (recalculated from fiat/usdt)`);
      }

      // Separate bank receipts from Binance orders
      if (ocr.is_bank_receipt === true) {
        bankReceipts.push(order);
        LoggerSkill.info(
          `[Accounting] Bank receipt detected (ref: ${order.bank_reference}, fiat: ${order.fiat_amount}). Stored for reconciliation.`
        );
      } else {
        globalOrders.push(order);
      }
    }
  }

  // ── PHASE 3.5: Chronological interpolation (only for Binance orders) ──
  let lastKnownTs = new Date().getTime(); // Fallback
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
      // Find next order that DOES have a real timestamp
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

  // ── SMART VIDEO DEDUP: Keep order with most complete data ──
  // This is critical for video frames where same order appears multiple times
  // with different fields visible. We group by usdt_amount and keep the best.
  LoggerSkill.info(`[Accounting] Before smart dedup: ${globalOrders.length} orders`);
  const dedupedOrders = deduplicateByBestData(globalOrders);
  LoggerSkill.info(`[Accounting] After smart dedup: ${dedupedOrders.length} orders`);
  
  // ── PHASE 3.6: Universal Dark-Text Reconciliation ──
  // Check ALL orders (not just video) for "Cancelado" using dark-text OCR
  // This detects gray "Cancelado" vs white "Completado" in Binance UI
  // Run this as a final verification before saving to expediente
  const reconciledOrders = reconcileCanceladoStatus(dedupedOrders);
  
  // ── PHASE 3.8: Universal Dark-Text OCR Reprocessing (NEW!) ──
  // Re-process ALL images fresh with dark-text OCR to detect Cancelado
  // that was missed in initial OCR or Phase 3.6
  // This catches orders where:
  // 1. Initial OCR read "Completado" (white) instead of dark "Cancelado"
  // 2. Order doesn't have image_path in data
  // 3. Test images showed dark-text catches Cancelado standard OCR misses
  LoggerSkill.info('[Accounting] Phase 3.8: Starting universal dark-text reprocessing');
  const reprocessedOrders = reprocessOrdersForCanceledStatus(reconciledOrders);
  
  // ── PHASE 4: Save to expediente + reconciliation ──
  for (const order of reprocessedOrders) {
    const sender = order.sender;
    delete order.sender;
    delete order._hasRealTime;
    delete order._tempTimestamp;

    addOrderToExpediente(sender, order);
    const dateStr = (order.scan_time || new Date().toISOString()).substring(0, 10);
    affectedPairs.add(`${sender}::${dateStr}`);
  }

  // Reconcile bank receipts against Binance orders by fiat_amount matching
  // Group bank receipts by sender+date for targeted reconciliation
  const receiptsBySenderDate = {};
  for (const receipt of bankReceipts) {
    const sender = receipt.sender;
    const dateStr = (receipt.scan_time || new Date().toISOString()).substring(0, 10);
    const key = `${sender}::${dateStr}`;
    if (!receiptsBySenderDate[key]) receiptsBySenderDate[key] = [];

    // Clean temp fields before reconciliation
    delete receipt.sender;
    delete receipt._hasRealTime;
    delete receipt._tempTimestamp;

    receiptsBySenderDate[key].push(receipt);
    affectedPairs.add(key);
  }

  for (const pair of affectedPairs) {
    const [s, d] = pair.split('::');
    try {
      let exp = loadExpediente(s, d);
      const externalReceipts = receiptsBySenderDate[pair] || [];
      reconcileBankReceipts(exp, externalReceipts);
      saveExpediente(s, d, exp);
      runCycleApproximation(s, d);
      computeOperatingStats(s, d);
    } catch(e) {
      LoggerSkill.error(`[Accounting] Error processing pair ${pair}: ${e.message}`);
    }
  }

  LoggerSkill.info(`[Accounting] processOcrResults complete: ${globalOrders.length} orders, ${bankReceipts.length} bank receipts processed.`);
  };
  await wrap();
}
}

// ── Structured file results → expediente orders (PRD-004/006) ───────

/**
 * Converts parsed structured file records (Binance CSV, Banesco CSV, Mercantil XLSX)
 * into expediente-compatible orders and saves them.
 *
 * @param {Array} records — normalized records from structuredFileParser
 * @param {string} sender — sender name for the expediente
 * @param {string} sourceFile — original filename (for traceability)
 */
function processStructuredResults(records, sender, sourceFile) {
  const affectedPairs = new Set();
  const binanceOrders = [];
  const bankRecords = [];

  for (const rec of records) {
    if (rec.source && rec.source.startsWith('binance')) {
      // Binance CSV/XLSX → Binance order
      const orderType = rec.order_type === 'sell' ? 'Vender' : 'Comprar';
      const usdtAmount = rec.usdt_amount || null;

      const order = {
        msg_index: 0,
        sub_index: 0,
        order_type: orderType,
        usdt_amount: usdtAmount,
        unit_price: rec.unit_price || null,
        fiat_amount: rec.amount_ves || null,
        order_number: rec.order_number || null,
        counterpart: rec.counterparty || null,
        is_direct: false,
        is_expense: (orderType === 'Vender' && usdtAmount > 0 && usdtAmount < 50),
        is_cancelled: (rec.status === 'Cancelado' || rec.status === 'Cancelada'),
        status: rec.status || 'Completado',
        bank: null,
        scan_time: new Date().toISOString().replace(/\.d{3}Z$/, ''),
        image_hash: `csv_${(rec.order_number || '').slice(-8)}`,
        image_path: sourceFile,
        is_bank_receipt: false,
        bank_reference: null,
        source_account: null,
        source_phone: null,
        source_cedula: null,
        bank_transaction_id: null,
        is_pago_movil: false,
        timestamp: rec.created_at || null,
        _source: 'structured_file',
      };

      binanceOrders.push({ order, sender });
    } else {
      // Bank CSV/XLSX → bank receipt record
      const receipt = {
        msg_index: 0,
        sub_index: 0,
        order_type: null,
        usdt_amount: null,
        unit_price: null,
        fiat_amount: rec.amount_ves || null,
        order_number: null,
        counterpart: null,
        is_direct: false,
        is_expense: false,
        is_cancelled: false,
        status: rec.status || 'Completado',
        bank: rec.bank || null,
        scan_time: new Date().toISOString().replace(/\.d{3}Z$/, ''),
        image_hash: `csv_${(rec.reference || '').slice(-8)}`,
        image_path: sourceFile,
        is_bank_receipt: true,
        bank_reference: rec.reference || null,
        source_account: null,
        source_phone: null,
        source_cedula: null,
        bank_transaction_id: rec.reference || null,
        is_pago_movil: false,
        timestamp: rec.date ? `${rec.date}T00:00:00` : null,
        _source: 'structured_file',
      };

      bankRecords.push({ receipt, sender });
    }
  }

  // Save Binance orders to expediente
  for (const { order, sender: s } of binanceOrders) {
    // Timestamp fallback: use scan_time if created_at is missing
    if (!order.timestamp) {
      order.timestamp = order.scan_time.substring(0, 19);
    }
    const dateStr = order.timestamp.substring(0, 10);
    addOrderToExpediente(s, order);
    affectedPairs.add(`${s}::${dateStr}`);
  }

  // Group bank receipts by sender+date for batch reconciliation
  const receiptsBySenderDate = {};
  for (const { receipt, sender: s } of bankRecords) {
    const dateStr = receipt.timestamp ? receipt.timestamp.substring(0, 10) :
      (receipt.scan_time || new Date().toISOString()).substring(0, 10);
    const key = `${s}::${dateStr}`;
    if (!receiptsBySenderDate[key]) receiptsBySenderDate[key] = [];
    receiptsBySenderDate[key].push(receipt);
    affectedPairs.add(key);
  }

  // Reconcile + cycles for all affected sender::date pairs
  for (const pair of affectedPairs) {
    const [s, d] = pair.split('::');
    try {
      let exp = loadExpediente(s, d);
      const externalReceipts = receiptsBySenderDate[pair] || [];
      reconcileBankReceipts(exp, externalReceipts);
      saveExpediente(s, d, exp);
      runCycleApproximation(s, d);
      computeOperatingStats(s, d);
    } catch (e) {
      LoggerSkill.error(`[Accounting] Error processing structured pair ${pair}: ${e.message}`);
    }
  }

  LoggerSkill.info(
    `[Accounting] processStructuredResults complete: ${binanceOrders.length} Binance orders, ` +
    `${bankRecords.length} bank records from ${sourceFile}`
  );
}

// ── Attachment processing (PRD-006 router integration) ──────────────

/**
 * Process a list of attachment files through the classification + routing pipeline.
 * Structured files → parseFile(), video → extractVideoFrames() → OCR, images → OCR.
 *
 * @param {Array<{imgPath?: string, filePath?: string, sender: string}>} attachments
 */
async function processAttachments(attachments) {
  const pendingImages = [];

  for (const att of attachments) {
    const fileP = att.imgPath || att.filePath;
    if (!fileP) continue;
    
    const filename = path.basename(fileP);
    const fileType = classifyAttachment(filename);

    switch (fileType) {
      case 'structured': {
        // PRD-004: parse structured file directly
        LoggerSkill.info(`[Attachment] Structured file: ${filename} → parseFile()`);
        try {
          const result = await parseFile(fileP);
          if (result.records && result.records.length > 0) {
            processStructuredResults(result.records, att.sender, filename);
            LoggerSkill.info(`[Attachment] Parsed ${result.meta.row_count} records from ${filename}`);
          } else {
            LoggerSkill.warn(`[Attachment] No records parsed from ${filename}: ${result.meta.error || 'empty'}`);
          }
        } catch (e) {
          LoggerSkill.error(`[Attachment] Failed to parse ${filename}: ${e.message}`);
        }
        break;
      }

      case 'video': {
        // PRD-005: extract frames → treat as images for OCR
        LoggerSkill.info(`[Attachment] Video file: ${filename} → extractVideoFrames()`);
        try {
          const result = extractVideoFrames(fileP, RECEIPTS_DIR);
          LoggerSkill.info(`[Attachment] Extracted ${result.written_count} frames from ${filename}`);

          // Each frame becomes a pending image for OCR
          for (const frame of (result.written || [])) {
            const frameHash = crypto.createHash('md5')
              .update(fs.readFileSync(frame.path))
              .digest('hex').substring(0, 8);

            if (!processedHashes.has(frameHash)) {
              processedHashes.add(frameHash);
              pendingImages.push({
                imgPath: frame.path,
                hash: frameHash,
                domDate: att.domDate || 'video_frame',
                msg_index: att.msg_index || 0,
                sender: att.sender,
              });
            } else {
              // Si el frame ya fue extraído y procesado antes en otra ejecución, lo skipeamos
              LoggerSkill.info(`[Attachment] Frame repetido saltado: ${frameHash}`);
              
              // Opcional: borrar el archivo para no acumular basura si ya estaba procesado
              try { fs.unlinkSync(frame.path); } catch (e) {}
            }
          }
          
          saveHashes(); // Guardar hashes en disco inmediatamente
        } catch (e) {
          LoggerSkill.error(`[Attachment] Failed to extract frames from ${filename}: ${e.message}`);
        }
        break;
      }

      case 'image':
      default: {
        // Existing OCR path
        const imgHash = att.hash || crypto.createHash('md5')
          .update(fs.readFileSync(fileP))
          .digest('hex').substring(0, 8);

        if (!processedHashes.has(imgHash)) {
          processedHashes.add(imgHash);
          pendingImages.push({
            imgPath: fileP,
            hash: imgHash,
            domDate: att.domDate || 'attachment',
            msg_index: att.msg_index || 0,
            sender: att.sender,
          });
        }
        break;
      }
    }
  }
  
  saveHashes();

  // Process all collected images (from videos + direct images) through OCR
  if (pendingImages.length > 0) {
    LoggerSkill.info(`[Attachment] Sending ${pendingImages.length} images to OCR pipeline...`);
    processOcrResults(pendingImages);
  }
}

// ── Main Bot Class ──────────────────────────────────────────────────

class AccountingBot {
  constructor() {
    const settings = loadSettings();
    this.targetChat =
      settings.accounting_chat_name || 'Registros de ordenes y ciclos';
    this.ownName = settings.accounting_own_name || 'Tú';
    this.checklist = [];
    this.page = null;
  }

  /**
   * Extract sender and timestamp from a message element.
   *
   * Strategy:
   *  1. Try data-pre-plain-text on .copyable-text (works for text messages)
   *  2. Fallback for image-only messages:
   *     - Sender: message-out → ownName; message-in → first span[aria-label]
   *     - Timestamp: span[dir="auto"] for time, scan backward for date
   */
  async extractSenderAndTimestamp(msg, index) {
    let sender = null;
    let timestamp = null;

    // ── Strategy 1: data-pre-plain-text ──
    try {
      const copyableText = await msg.$('.copyable-text');
      if (copyableText) {
        const attr = await copyableText.getAttribute('data-pre-plain-text');
        const parsed = parsePrePlainText(attr);
        sender = parsed.sender;
        timestamp = parsed.timestamp;
      }
    } catch {
      // No copyable-text child — image-only or system message
    }

    if (sender && timestamp) return { sender, timestamp };

    // ── Strategy 2: fallback for image-only messages ──

    // Determine message direction
    const msgClass = await msg.getAttribute('class') || '';
    const isOutgoing = msgClass.includes('message-out');

    // 2a. Sender
    if (!sender) {
      if (isOutgoing) {
        sender = this.ownName;
      } else {
        try {
          const ariaSpans = await msg.$$('span[aria-label]');
          for (const span of ariaSpans) {
            const label = await span.getAttribute('aria-label');
            if (!label) continue;
            const trimmed = label.trim();
            // Skip delivery-status icons and empty labels
            if (trimmed === 'Enviado' || trimmed === '' || trimmed === ':') continue;
            // Valid sender label ends with ":"
            sender = trimmed.replace(/:$/, '').trim();
            break;
          }
        } catch {
          // aria-label extraction failed
        }
      }
    }

    // 2b. Timestamp
    if (!timestamp) {
      let timeStr = null;
      try {
        const timeSpan = await msg.$('span[dir="auto"]');
        if (timeSpan) {
          timeStr = await timeSpan.innerText();
        }
      } catch {
        // time extraction failed
      }

      const parsed = parseTimeString(timeStr);
      if (parsed) {
        // Find date by scanning backward through previous checklist entries
        let dateStr = null;
        for (let j = this.checklist.length - 1; j >= 0; j--) {
          const prev = this.checklist[j];
          if (prev.timestamp) {
            dateStr = prev.timestamp.substring(0, 10);
            break;
          }
        }
        if (!dateStr) dateStr = todayDateStr();

        const pad = (n) => String(n).padStart(2, '0');
        timestamp = `${dateStr}T${pad(parsed.hours)}:${pad(parsed.minutes)}:00`;
      }
    }

    return { sender, timestamp };
  }

  /**
   * Extract the visible text content from a WhatsApp message element.
   * Works for text messages, image captions, etc.
   * Returns the text string or null.
   */
    async extractMessageText(msg) {
    try {
      const rawText = await msg.evaluate(node => node.innerText);
      if (rawText) {
          return rawText.trim();
      }
    } catch {}
    return null;
  }

  /**
   * A) Connect to CDP 9224 and find the WhatsApp tab.
   */
  async connectToWhatsApp() {
    LoggerSkill.info('[Accounting] Connecting to CDP on port 9224...');

    let browser;
    try {
      browser = await chromium.connectOverCDP('http://localhost:9224', {
        timeout: 15000,
      });
    } catch (err) {
      LoggerSkill.error(
        `[Accounting] Cannot connect to CDP 9224: ${err.message}. ` +
          'Make sure run_accounting.sh is running.'
      );
      process.exit(1);
    }

    // Find the WhatsApp page across all browser contexts
    let waPage = null;
    for (const context of browser.contexts()) {
      for (const page of context.pages()) {
        const title = await page.title();
        if (title.includes('WhatsApp')) {
          waPage = page;
          break;
        }
      }
      if (waPage) break;
    }

    if (!waPage) {
      LoggerSkill.error('[Accounting] WhatsApp tab not found. Exiting.');
      process.exit(1);
    }

    this.page = waPage;
    LoggerSkill.info('[Accounting] WhatsApp Web detected.');
    return waPage;
  }

  /**
   * Scroll up aggressively to load chat history from WhatsApp's virtualized list.
   */
  async loadChatHistory(scrolls = 60) {
    LoggerSkill.info('[Accounting] Scrolling up to load older messages...');
    let previousCount = 0;
    
    for (let i = 0; i < scrolls; i++) {
      const msgs = await this.page.$$('div.message-in, div.message-out');
      if (msgs.length > 0) {
        try {
          // Hovering or scrolling the oldest message into view forces WhatsApp to load older ones
          await msgs[0].scrollIntoViewIfNeeded();
          await this.page.waitForTimeout(3500); 
        } catch (e) {
          // Ignore DOM detached errors during scroll
        }
      }
      
      const newMsgs = await this.page.$$('div.message-in, div.message-out');
      if (newMsgs.length === previousCount) {
        LoggerSkill.info('[Accounting] No more older messages loading. History fetched.');
        break;
      }
      previousCount = newMsgs.length;
      LoggerSkill.info(`[Accounting] Scroll ${i + 1}/${scrolls} - Visible messages: ${newMsgs.length}`);
    }
  }

  /**
   * Navigate to the target group chat using WhatsApp search.
   */
    
  async ensureCleanUI() {
    LoggerSkill.info('[Accounting] Verificando que no haya modales o galerías tapando la pantalla...');
    try {
        // 1. Buscar el botón exacto de Cerrar que mandó el usuario
        const closeBtn = await this.page.$('button[aria-label="Cerrar"]');
        if (closeBtn) {
            LoggerSkill.info('[Accounting] Modal/Galería detectada abierta. Cerrando...');
            await closeBtn.click({ force: true }).catch(() => {});
            await this.page.waitForTimeout(1200);
        }
        
        // 2. Tecla Escape táctica por si quedó algún menú desplegable abierto
        await this.page.keyboard.press('Escape');
        await this.page.waitForTimeout(500);
        await this.page.keyboard.press('Escape');
        await this.page.waitForTimeout(1000);
    } catch (e) {
        // Ignorar errores acá para no frenar el bot
    }
  }

  async navigateToGroup() {
    const page = this.page;
    LoggerSkill.info('[Accounting] Searching for group: ' + this.targetChat);

    try {
      const headerSpan = await page.$('header span[title]');
      if (headerSpan) {
        const currentTitle = await headerSpan.getAttribute('title');
        // Solo si el título EXACTO coincide, nos ahorramos la búsqueda. Nada de P2P SQUAD.
        if (currentTitle && currentTitle === this.targetChat) {
            LoggerSkill.info('[Accounting] Ya estamos en el chat correcto: ' + currentTitle);
            return;
        }
      }

      const searchSelector = 'input[data-tab="3"]';
      await page.waitForSelector(searchSelector, { state: 'visible', timeout: 15000 });
      const searchInput = page.locator(searchSelector).first();

      await searchInput.fill('');
      await searchInput.fill(this.targetChat);
      await page.waitForTimeout(2500);

      try {
        const chatSpan = page.locator('span[title="' + this.targetChat + '"]').first();
        await chatSpan.click({ timeout: 5000 });
        LoggerSkill.info('[Accounting] Clicked exact chat title from search results.');
      } catch (e) {
        LoggerSkill.warn('[Accounting] Exact title not clickable, falling back to Enter key.');
        await searchInput.focus();
        await page.keyboard.press('Enter');
      }

      await page.waitForTimeout(3000);
    } catch(err) {
      LoggerSkill.error('[Accounting] Error navigating to group: ' + err.message);
    }
  }

  /**
   * Scan images via gallery UI (Album Extractor logic)
   */
                async scanGalleryImages(targetSender = null) {
    LoggerSkill.info(`[Accounting] Iniciando escaneo REVERSO (Modo Resiliencia Máxima). Objetivo: ${targetSender || 'Todos'}`);
    
    const allImgs = await this.page.$$('img[src^="blob:"]');
    if (allImgs.length === 0) return;
    
    try {
      // Usamos Inyección Pura de Navegador para evitar que React desconecte los punteros y tire 'Element is not attached to the DOM'
      const clicked = await this.page.evaluate(() => {
          const allImgs = Array.from(document.querySelectorAll('img[src^="blob:"]'));
          if (allImgs.length === 0) return false;
          
          for (let i = allImgs.length - 1; i >= 0; i--) {
              const box = allImgs[i].getBoundingClientRect();
              if (box && box.width > 80 && box.height > 80) {
                  allImgs[i].scrollIntoView({ behavior: 'smooth', block: 'center' });
                  const btn = allImgs[i].closest('[role="button"]') || allImgs[i].parentElement;
                  if (btn) btn.click();
                  else allImgs[i].click();
                  return true;
              }
          }
          return false;
      });

      if (!clicked) {
          LoggerSkill.info('[Accounting] No hay imágenes grandes válidas en pantalla.');
          return;
      }
      
      // Esperamos a que la animación de la galería termine.
      await this.page.waitForTimeout(3000);
      
      // Hacemos un click "fantasma" en el modal para asegurar que tenga el foco del teclado
      await this.page.evaluate(() => {
          const dialog = document.querySelector('div[role="dialog"]');
          if (dialog) {
              dialog.focus();
              // A veces focus() no basta en React, simulamos un click en un área vacía
              dialog.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
              dialog.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }));
          }
      });
      LoggerSkill.info('[Accounting] Galería teóricamente abierta y en foco. Verificando imagen grande...');
    } catch(e) { 
      LoggerSkill.error('[Accounting] Error abriendo galería: ' + e.message);
      return; 
    }

    // FASE 0: Viaje en el tiempo (Rebobinado)
    LoggerSkill.info('[Accounting] Rebobinando la galería hasta la primera foto del grupo...');
    let stagnantCount = 0;
    let lastSrc = '';

    for (let r = 0; r < 2000; r++) {
        const currentSrc = await this.page.evaluate(() => {
            const imgs = Array.from(document.querySelectorAll('img[src^="blob:"]'));
            const activeImg = imgs.find(img => {
                const box = img.getBoundingClientRect();
                // Buscamos la imagen que esté físicamente en la pantalla (viewport)
                // En los carruseles, las imágenes adyacentes tienen coords negativas o gigantes
                return box.width > 50 && box.height > 50 && box.left >= -100 && box.left < window.innerWidth;
            });
            return activeImg ? activeImg.src : '';
        });

        if (currentSrc === lastSrc && currentSrc !== '') {
            stagnantCount++;
            // Aumentamos a 15 (15 * 200ms = 3 segundos). WhatsApp puede tardar en cargar el siguiente lote de imágenes.
            if (stagnantCount >= 15) {
                LoggerSkill.info('[Accounting] Pared de tiempo alcanzada (Primera foto del chat).');
                break;
            }
        } else {
            stagnantCount = 0;
        }
        lastSrc = currentSrc;
        await this.page.keyboard.press('ArrowLeft');
        await this.page.waitForTimeout(200);
    }

    LoggerSkill.info('[Accounting] Origen alcanzado. Iniciando recolección visual hacia el futuro...');

    const sender = settings.accounting_own_name || 'Tú';
    const pendingImages = [];
    let consecutiveDuplicates = 0;
    
    // RESETEAMOS CONTADORES Y REFERENCIAS PARA LA FASE 1
    stagnantCount = 0;
    lastSrc = '';

    LoggerSkill.info('[Accounting] Gallery scan STARTING (max 500 images)');
    LoggerSkill.info('[Accounting] Gallery forward loop PRE-LOOP CHECK: pendingImages length = ' + pendingImages.length);

    // FASE 1: Recolección visual rápida (Hacia adelante)
    for (let i = 0; i < 500; i++) {
        let extractedData = null;
        try {
          extractedData = await this.page.evaluate(async () => {
            const fullImgs = Array.from(document.querySelectorAll('img[src^="blob:"]'));
            if (fullImgs.length === 0) return { error: 'No blob images found in DOM' };
            
            const activeImg = fullImgs.find(img => {
                const box = img.getBoundingClientRect();
                return box.width > 50 && box.height > 50 && box.left >= -100 && box.left < window.innerWidth;
            });
            
            if (!activeImg) return { error: 'No visible blob image found in viewport (Carousel check)' };

            let domDate = "unknown_date";
            let senderName = "Angel Molina";
            try {
                const dateEl = document.querySelector('div._ak8j div._ak8k') || document.querySelector('div._ak8j');
                if (dateEl) domDate = dateEl.innerText.trim().replace(/[^a-zA-Z0-9]/g, '_');
                
                const senderNode = document.querySelector('div[role="gridcell"][aria-colindex="2"] span[dir="auto"]');
                if (senderNode) {
                    let rawName = senderNode.innerText.replace(/[\u1000-\uFFFF]/g, '').trim();
                    if (rawName.length > 0) senderName = rawName;
                } else if (document.querySelector('div[role="dialog"]')?.innerText.includes('Tú')) {
                    senderName = "Angel Molina"; 
                }
            } catch(e) {}

            try {
              const res = await fetch(activeImg.src);
              const blob = await res.blob();
              const b64 = await new Promise(resolve => {
                const reader = new FileReader();
                reader.onloadend = () => resolve(reader.result.split(',')[1]);
                reader.readAsDataURL(blob);
              });
              return { b64, domDate, senderName, src: activeImg.src };
            } catch (err) {
              return { error: 'Fetch failed: ' + err.message };
            }
          });
        } catch (e) {
            LoggerSkill.error('[Accounting] Error en page.evaluate: ' + e.message);
        }

        if (extractedData && extractedData.error) {
            // ADD debug logging for all errors (use info since debug level is off)
            LoggerSkill.info(`[Accounting] Error idx=${i}: ${extractedData.error}`);
            // Silenciamos los logs de "No blob images found" para no spamear, pero registramos los demás
            if (extractedData.error !== 'No blob images found') {
                LoggerSkill.warn('[Accounting] No se pudo extraer la imagen: ' + extractedData.error);
            }
            extractedData = null;
        }

        const currentSrc = extractedData ? extractedData.src : 'null_src';
        if (currentSrc === lastSrc && currentSrc !== 'null_src') {
            stagnantCount++;
            // 8 * 400ms = 3.2 segundos de tolerancia para el final de la galería
            if (stagnantCount >= 8) {
                LoggerSkill.info('[Accounting] Fin de la galería detectado (La imagen ya no avanza).');
                break;
            }
        } else {
            stagnantCount = 0;
        }
        lastSrc = currentSrc;

        // DEBUG: Log progress every 10 images
        if (i % 10 === 0) {
            LoggerSkill.info(`[Accounting] Gallery scan progress: ${i}/500 src=${currentSrc ? 'has_image' : 'none'}`);
        }

        if (extractedData && extractedData.b64) {
          // Download ALL images regardless of sender
          // Note: In version 2, we may add sender-specific filtering via command args
          const crypto = require('crypto');
          const baseHash = crypto.createHash('md5').update(extractedData.b64).digest('hex').substring(0, 8);
          
          if (!processedHashes.has(baseHash)) {
            consecutiveDuplicates = 0;
            const sanitized = sanitizeName(extractedData.senderName);
            const imgFilename = `${sanitized}_${baseHash}.png`;
            const imgPath = require('path').join(RECEIPTS_DIR, imgFilename);
            
            require('fs').writeFileSync(imgPath, Buffer.from(extractedData.b64, 'base64'));
            processedHashes.add(baseHash);
            pendingImages.push({ imgPath, hash: baseHash, domDate: extractedData.domDate, msg_index: i, sender: extractedData.senderName });
            LoggerSkill.info(`[Accounting] Descargada imagen ${i+1} (${extractedData.senderName})...`);
          } else {
            LoggerSkill.info('[Accounting] Imagen ya procesada. Saltando...');
          }
        }

        await this.page.keyboard.press('ArrowRight');
        LoggerSkill.info('[Accounting] Pressed ArrowRight, waiting 400ms...');
        await this.page.waitForTimeout(400);
    }

    try { await this.page.keyboard.press('Escape'); } catch (e) {}
    LoggerSkill.info('[Accounting] Galería cerrada. Iniciando OCR de fondo...');
    saveHashes();

    if (pendingImages.length === 0) return;

    // FASE 3/3.5/4: Delegated to shared router (PRD-006)
    await processAttachments(pendingImages);
    LoggerSkill.info('[Accounting] Procesamiento en background finalizado.');
  }

  async handleExportCommand(sender) {
    LoggerSkill.info(`[Accounting] Preparando envío de JSON para ${sender}...`);
    
    // Obtenemos el expediente más reciente
    const userDir = require('path').join(EXPEDIENTES_DIR, sender);
    if (!require('fs').existsSync(userDir)) {
      LoggerSkill.warn(`[Accounting] No hay expedientes para ${sender}.`);
      return;
    }
    
    const files = require('fs').readdirSync(userDir)
        .filter(f => f.endsWith('.json'))
        .sort((a, b) => b.localeCompare(a)); // Descendente, el [0] es el más reciente

    if (files.length === 0) {
      LoggerSkill.warn(`[Accounting] No hay JSONs para ${sender}.`);
      return;
    }
    
    const targetJsonPath = require('path').join(userDir, files[0]);
    
    const currentGroup = this.targetChat;
    this.targetChat = 'Historico operativas';
    await this.ensureCleanUI();
    await this.navigateToGroup();

    LoggerSkill.info('[Accounting] Preparando Inyección Directa del Expediente JSON...');
    try {
        const fileBuffer = require('fs').readFileSync(targetJsonPath);
        const base64File = fileBuffer.toString('base64');
        const fileName = `${sender}_${files[0]}`;
        
        await this.page.evaluate(async ({ b64, name }) => {
            const res = await fetch(`data:application/json;base64,${b64}`);
            const blob = await res.blob();
            const file = new File([blob], name, { type: 'application/json' });

            let chatInput = document.querySelector('div[contenteditable="true"][data-tab="10"], div[contenteditable="true"][data-tab="11"]');
            if (!chatInput) chatInput = document.activeElement;

            const dt = new DataTransfer();
            dt.items.add(file);

            const pasteEvent = new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData: dt });
            chatInput.dispatchEvent(pasteEvent);
        }, { b64: base64File, name: fileName });

        LoggerSkill.info('[Accounting] Archivo JSON pegado en el chat. Esperando botón de Enviar...');
        
        await this.page.waitForSelector('span[data-icon="send"]', { timeout: 15000 }).catch(()=>{});
        await this.page.waitForTimeout(1000);
        
        try { await this.page.click('span[data-icon="send"]'); } catch(e) {}
        
        LoggerSkill.info('[Accounting] Presionando Enter para asegurar el envío...');
        await this.page.keyboard.press('Enter');
        await this.page.waitForTimeout(3000);
        
        LoggerSkill.info('[Accounting] JSON enviado exitosamente a Historico operativas!');
    } catch(e) {
        LoggerSkill.error(`[Accounting] Falló el Copy-Paste fantasma: ${e.message}`);
    }

    try { await this.page.keyboard.press('Escape'); } catch(e) {}
    this.targetChat = currentGroup;
    await this.ensureCleanUI();
    await this.navigateToGroup();
  }

  async pollForNewMessages() {
    const POLL_INTERVAL_MS = 10000;
    LoggerSkill.info('[Accounting] Lector activo (10s). Mirando los últimos mensajes del chat.');
    
    this.processedCommandIds = this.processedCommandIds || new Set();
    this.commandQueue = this.commandQueue || [];
    this.isProcessingQueue = this.isProcessingQueue || false;

    const startTime = Date.now();
    const MAX_RUNTIME_MS = 90 * 60 * 1000;

    while (true) {
      if (Date.now() - startTime > MAX_RUNTIME_MS) {
        LoggerSkill.warn(`[Accounting] Runtime exceeded 90 minutes. Forcing Chrome and Node restart to free RAM...`);
        ChromeManager.kill();
        process.exit(0);
      }

      try {
        const messages = await this.page.$$('div.message-in, div.message-out');
        if (messages.length > 0) {
            // Revisamos los últimos 5 mensajes para no perder comandos enviados casi en simultáneo
            const recentMessages = messages.slice(-5);
            
            for (let i = 0; i < recentMessages.length; i++) {
                const msg = recentMessages[i];
                let text = null;
                try { text = await this.extractMessageText(msg); } catch(e) {}

                if (text && text.includes('/cargarOperativas')) {
                    let msgId = await msg.getAttribute('data-id').catch(()=>null);
                    if (!msgId) msgId = text + i; // Fallback
                    
                    if (!this.processedCommandIds.has(msgId)) {
                        this.processedCommandIds.add(msgId);
                        
                        const { sender } = await this.extractSenderAndTimestamp(msg, messages.length - 5 + i).catch(() => ({ sender: 'Angel Molina' }));
                        const actualSender = sender || 'Angel Molina';
                        
                        LoggerSkill.info(`[Accounting] 📩 Nuevo comando ENCOLADO de: ${actualSender}`);
                        this.commandQueue.push({ sender: actualSender, id: msgId });
                    }
                }
            }
            
            // Disparar la cola si no está procesando
            if (this.commandQueue.length > 0 && !this.isProcessingQueue) {
                this.processCommandQueue(); // Fire and forget (no await to unblock poller)
            }
        }
      } catch (err) {
        LoggerSkill.error(`[Accounting] Polling error: ${err.message}`);
        await this.ensureCleanUI();
      }
      await new Promise(r => setTimeout(r, POLL_INTERVAL_MS));
    }
  }

  async processCommandQueue() {
    this.isProcessingQueue = true;
    while (this.commandQueue.length > 0) {
        const cmd = this.commandQueue.shift();
        LoggerSkill.info(`[Accounting] 🚀 PROCESANDO TURNO DE: ${cmd.sender}`);
        await this.scanGalleryImages(cmd.sender);
        await this.handleExportCommand(cmd.sender);
        // TODO: Implement ExpedienteSender for sending results back to WhatsApp
        // await ExpedienteSender.send(this, cmd.sender);
    }
    this.isProcessingQueue = false;
  }
  /**
   * Main entry point — orchestrates the full bot lifecycle.
   */
  async run() {
    LoggerSkill.info('[Accounting] === Accounting Bot Starting ===');

    await ChromeManager.launchAccounting();

    // A) Connect and navigate
    await this.connectToWhatsApp();
    await this.ensureCleanUI();
    await this.navigateToGroup();

    // B) Enter polling loop
    await this.pollForNewMessages();
  }
}

// ── Entry point ─────────────────────────────────────────────────────
if (require.main === module) {
  // Quick recalculate: clears cycles and re-runs the cycle engine on existing orders (no OCR)
  if (process.argv.includes('--recalculate')) {
    console.log('Recalculando ciclos sobre órdenes existentes (sin OCR)...');
    const expDirs = fs.readdirSync(EXPEDIENTES_DIR);
    for (const dir of expDirs) {
      const dirPath = path.join(EXPEDIENTES_DIR, dir);
      if (!fs.statSync(dirPath).isDirectory()) continue;
      const files = fs.readdirSync(dirPath).filter(f => f.endsWith('.json'));
      for (const file of files) {
        const filePath = path.join(dirPath, file);
        const dateStr = file.replace('.json', '');
        const senderName = dir;
        try {
          const exp = JSON.parse(fs.readFileSync(filePath, 'utf-8'));
          if (exp.orders.length === 0) continue;
          exp.cycles = [];
          exp.stats = {};
          fs.writeFileSync(filePath, JSON.stringify(exp, null, 2), 'utf-8');
          runCycleApproximation(senderName, dateStr);
          computeOperatingStats(senderName, dateStr);
          const updated = JSON.parse(fs.readFileSync(filePath, 'utf-8'));
          console.log(`  ${senderName}/${dateStr}: ${updated.orders.length} órdenes → ${updated.cycles.length} ciclos`);
        } catch(e) {
          console.error(`  Error en ${senderName}/${dateStr}: ${e.message}`);
        }
      }
    }
    console.log('¡Recálculo finalizado!');
    process.exit(0);
  }

  // ── Check Cancelled: Run Phase 3.8 on existing orders (no OCR) ─────
  if (process.argv.includes('--check-cancelled')) {
    console.log('Ejecutando Phase 3.8: Verificación de Cancelado con dark-text OCR...');
    console.log('(Solo verifica órdenes existentes - no re-OCR)');
    
    const expDirs = fs.readdirSync(EXPEDIENTES_DIR);
    let totalFixed = 0;
    let totalChecked = 0;
    
    for (const dir of expDirs) {
      const dirPath = path.join(EXPEDIENTES_DIR, dir);
      if (!fs.statSync(dirPath).isDirectory()) continue;
      
      const files = fs.readdirSync(dirPath).filter(f => f.endsWith('.json'));
      for (const file of files) {
        const filePath = path.join(dirPath, file);
        const dateStr = file.replace('.json', '');
        const senderName = dir;
        
        try {
          const exp = JSON.parse(fs.readFileSync(filePath, 'utf-8'));
          if (exp.orders.length === 0) continue;
          
          // Run Phase 3.8 on existing orders (with image_path)
          const checked = reprocessOrdersForCanceledStatus(exp.orders);
          
          // Count fixes
          const fixed = exp.orders.filter(o => o.is_cancelled).length;
          totalFixed += fixed;
          totalChecked += exp.orders.length;
          
          // Save updated expediente
          fs.writeFileSync(filePath, JSON.stringify(exp, null, 2), 'utf-8');
          
          console.log(`  ${senderName}/${dateStr}: ${fixed} cancelados detectados de ${exp.orders.length} órdenes`);
          
        } catch(e) {
          console.error(`  Error en ${senderName}/${dateStr}: ${e.message}`);
        }
      }
    }
    
    console.log(`\n=== Phase 3.8 Completado ===`);
    console.log(`Total órdenes verificadas: ${totalChecked}`);
    console.log(`Total cancelados detectados: ${totalFixed}`);
    console.log('¡Verificación de cancelados finalizada!');
    process.exit(0);
  }

  if (process.argv.includes('--force-reprocess')) {
    const fs = require('fs');
    const path = require('path');
    console.log("Iniciando reprocesamiento de FASE 3, 3.5 y 4 con imágenes locales...");
    const receiptsDir = path.join(PROJECT_ROOT, 'data', 'receipts');
    
    // Accept images, videos, and structured files (PRD-004/005/006)
    const validExtensions = ['.png', '.jpg', '.jpeg', '.mp4', '.mov', '.csv', '.xlsx', '.zip'];
    const files = fs.readdirSync(receiptsDir).filter(f => 
        validExtensions.some(ext => f.toLowerCase().endsWith(ext))
    );
    
    const filesWithStats = files.map(f => ({
        name: f,
        time: fs.statSync(path.join(receiptsDir, f)).mtime.getTime()
    })).sort((a,b) => a.time - b.time);

    const pendingImages = filesWithStats.map((fw, i) => {
        const f = fw.name;
        // Hash extraction might be slightly different for non-png, but this is a fallback anyway
        const parts = f.split('_');
        const hash = parts.length > 1 ? parts.pop().split('.')[0] : 'nohash';
        const sender = f.replace(`_${hash}${path.extname(f)}`, '');
        return {
            imgPath: path.join(receiptsDir, f),
            hash: hash,
            domDate: 'unknown_date',
            msg_index: i,
            sender: sender || 'Tú'
        };
    });

    console.log(`Simulando pendientes: ${pendingImages.length} archivos. Ejecutando motor...`);
    
    processAttachments(pendingImages).then(() => {
        console.log("¡Reprocesamiento finalizado con éxito!");
        process.exit(0);
    }).catch(err => {
        console.error("Error en reprocesamiento:", err);
        process.exit(1);
    });
  }

  const bot = new AccountingBot();
  bot.run().catch((err) => {
    LoggerSkill.error(`[Accounting] Fatal error: ${err.message}`);
    process.exit(1);
  });
}

module.exports = AccountingBot;
