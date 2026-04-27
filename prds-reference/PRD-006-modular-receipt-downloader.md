# PRD-006 — Modular Receipt Downloader with Structured File Prioritization
**Integration Module | God Analyzer Beta**

---

## 1. Purpose

Extend the existing WhatsApp attachment downloader to:
1. **Detect and prioritize structured files** (PDF, XLSX, CSV, ZIP) over images — they process faster and yield higher-confidence data
2. **Route files to the correct parser** (structured file engine vs OCR image pipeline)
3. **Identify bank source from file content** so structured file records are tagged correctly before reconciliation

This module is an extension of the existing downloader, not a replacement. It adds a pre-processing classification step and a priority queue.

---

## 2. Current State (Do Not Break)

The existing downloader:
- Monitors WhatsApp via Playwright/CDP on debug port 9223
- Downloads image attachments to `data/receipts/`
- Computes MD5 hash, checks `data/processed_hashes.json`, skips if already processed
- Passes new images to Python OCR via `extractor.py`

This behavior must remain completely intact. The new module only **adds** file type detection and routing on top.

---

## 3. File Type Detection & Priority Queue

When the downloader detects a new attachment, classify it before adding to queue:

```javascript
// src/skills/attachmentClassifier.js

const STRUCTURED_EXTENSIONS = ['.pdf', '.xlsx', '.xls', '.csv', '.zip'];
const IMAGE_EXTENSIONS = ['.png', '.jpg', '.jpeg', '.webp'];
const VIDEO_EXTENSIONS = ['.mp4', '.mov', '.avi'];

function classifyAttachment(filename, mimeType) {
  const ext = path.extname(filename).toLowerCase();
  
  if (STRUCTURED_EXTENSIONS.includes(ext)) return 'structured';
  if (IMAGE_EXTENSIONS.includes(ext)) return 'image';
  if (VIDEO_EXTENSIONS.includes(ext)) return 'video';
  
  // MIME type fallback
  if (mimeType?.includes('spreadsheet') || mimeType?.includes('excel')) return 'structured';
  if (mimeType?.includes('pdf')) return 'structured';
  if (mimeType?.includes('csv') || mimeType?.includes('text/plain')) {
    // Only if filename suggests financial data
    if (/cuenta|corriente|historial|binance/i.test(filename)) return 'structured';
  }
  
  return 'image'; // default: try OCR
}
```

### Priority Queue Order

1. **Structured files** (PDF, XLSX, CSV, ZIP) — process first, fastest, highest confidence
2. **Videos** (MP4) — process second, moderate speed
3. **Images** (PNG, JPG) — process last, slowest (OCR)

Within each tier, process in **chronological order** (WhatsApp message timestamp).

---

## 4. Bank Identification from File Content

For structured files, identify the bank **before** routing:

```javascript
// src/skills/attachmentClassifier.js

function detectBankFromFile(filename, firstBytes) {
  const f = filename.toLowerCase();
  
  // Filename-based detection
  if (f.includes('mercantil') || f.includes('detalle_de_cuenta')) return 'mercantil';
  if (f.includes('banesco') || f.includes('cuenta_corriente')) return 'banesco';
  if (f.includes('binance') || f.includes('historial-de-ordenes') || f.includes('c2c')) return 'binance';
  if (f.includes('bnc') || f.includes('banco_nacional')) return 'bnc';
  if (f.includes('bdv') || f.includes('banco_de_venezuela')) return 'bdv';
  if (f.includes('bancamiga')) return 'bancamiga';
  
  // Content-based detection for ambiguous filenames
  // firstBytes: first 500 chars of text content (pre-read)
  if (firstBytes) {
    const preview = firstBytes.toLowerCase();
    if (preview.includes('mercantil')) return 'mercantil';
    if (preview.includes('banesco')) return 'banesco';
    if (preview.includes('número de pedido') || preview.includes('tipo de orden')) return 'binance';
    if (preview.includes('bnc')) return 'bnc';
  }
  
  return 'unknown';
}
```

---

## 5. Routing Logic

```javascript
// src/skills/attachmentRouter.js

async function routeAttachment(filePath, fileType, bank) {
  switch (fileType) {
    case 'structured':
      // Route to structured file parser (PRD-004)
      const records = await structuredFileParser.parseFile(filePath, { bank });
      await reconcileStructuredRecords(records, bank);
      break;
      
    case 'video':
      // Route to video frame extractor (PRD-005)
      const frames = await videoFrameExtractor.extractVideoFrames(filePath, RECEIPTS_DIR);
      // Frames land in data/receipts/, picked up in next image processing cycle
      break;
      
    case 'image':
      // Existing path — no change
      await processImageWithOCR(filePath);
      break;
  }
}
```

---

## 6. ZIP Handling Integration

Before routing a ZIP file:
1. Call `zipHandler.preExtractZip(zipPath)` (from PRD-004)
2. Get array of `{path, type}` for extracted files
3. Classify and route each extracted file independently
4. Tag all extracted records with `zip_source: path.basename(zipPath)`

```javascript
async function handleZipFile(zipPath) {
  const extracted = await zipHandler.preExtractZip(zipPath);
  for (const { path: extractedPath, type } of extracted) {
    const bank = detectBankFromFile(extractedPath, null);
    await routeAttachment(extractedPath, type, bank);
  }
}
```

---

## 7. Structured File Storage

Structured file parsing results are stored separately from OCR receipts:

```
data/structured_imports/
  {bank}/
    {YYYY-MM-DD}_{filename_stem}.json    ← normalized records array
```

Example:
```
data/structured_imports/banesco/2026-04-19_Cuenta_Corriente_xxxx2414.json
data/structured_imports/mercantil/2026-04-19_Detalle_de_cuenta_0529.json
data/structured_imports/binance/2026-04-19_Historial-de-ordenes-C2C.json
```

The bot reads these during reconciliation alongside OCR receipts. **Reconciliation logic in `accountingBot.js` is not modified** — instead, `structuredFileParser` outputs records in the same schema that reconciliation already expects.

---

## 8. De-duplication for Structured Files

Structured files may overlap with already-processed OCR receipts (e.g., a PDF bank statement covers the same transactions as individually photographed receipts).

Dedup key per bank:
- **Binance**: `order_number`
- **Mercantil**: `reference` + `date`
- **Banesco**: `reference` + `date` + `amount_ves`
- **BNC**: `reference` (best-effort, may have low confidence)

When a structured file record matches an existing OCR receipt:
- Keep both in data store
- Flag the OCR receipt as `confirmed_by_structured: true`
- Use structured file data to **fill null fields** in OCR receipt (e.g., date for BNC)

---

## 9. Logging

```javascript
// Per-file processing log
console.log(`[DOWNLOADER] ${filename} → type=${fileType} bank=${bank} priority=${priority}`);

// Per-batch summary
console.log(`[DOWNLOADER] Queue: ${structured} structured, ${videos} videos, ${images} images`);
console.log(`[DOWNLOADER] Processing structured files first...`);
```

---

## 10. No-Touch Boundaries

| File | Status |
|------|--------|
| `accountingBot.js` | DO NOT MODIFY — only add calls to new modules |
| `data/receipts/` | DO NOT DELETE — video frames are added here |
| `data/processed_hashes.json` | Existing dedup — extend with structured file hashes |
| `runCycleApproximation()` | DO NOT TOUCH |
| `isSameRealOrder()` | DO NOT TOUCH |
| All OCR extractors | DO NOT MODIFY |

---

## 11. Agent Instructions

```
TASK: Build modular receipt downloader extension
FILES TO CREATE:
  - src/skills/attachmentClassifier.js
  - src/skills/attachmentRouter.js
  (zipHandler.js is covered in PRD-004)

INTEGRATION POINT in accountingBot.js:
  - Find where images are downloaded and enqueued for processing
  - Add ONE call: const { fileType, bank } = classifyAttachment(filename, mimeType)
  - Add ONE call: await routeAttachment(localPath, fileType, bank)
  - Do not change anything else in accountingBot.js

PRIORITY RULE:
  - Structured files first, then videos, then images
  - Implement a simple array-based priority queue (no external deps needed)
  - Process all structured files before any OCR images

BANESCO DATE RULE:
  - Any date 20/04/2026 in Banesco CSV → adjust to 19/04/2026
  - This rule is implemented in banescoCSV.js (PRD-004), not here

TEST:
  - classifyAttachment('Cuenta_Corriente_xxxx2414.csv', null) → 'structured'
  - classifyAttachment('Bancamiga_bank_transfer.jpeg', null) → 'image'  
  - classifyAttachment('screen-20260419-144917.mp4', null) → 'video'
  - classifyAttachment('Binance-Historial.zip', null) → 'structured'
  - detectBankFromFile('Cuenta_Corriente_xxxx2414_-_2026-04.csv', null) → 'banesco'
  - detectBankFromFile('Detalle_de_cuenta_001762180529.pdf', null) → 'mercantil'
```
