# God Analyzer Beta — Procedural Context

## What This Project Does

A WhatsApp Web accounting bot for Venezuelan P2P crypto (Binance USDT/VES) trading. It:

1. **Connects** to WhatsApp Web via Playwright + Chrome CDP (port 9223)
2. **Scans** the chat "Registros de ordenes y ciclos" for images
3. **Downloads** images to `data/receipts/`
4. **OCR processes** each image via Python/Tesseract to extract:
   - Binance P2P orders (buy/sell USDT with amounts, prices, counterparts, timestamps)
   - Bank receipts (reference numbers, accounts, amounts in VES)
5. **Reconciles** bank receipts against Binance orders by matching `fiat_amount` (±1 VES)
6. **Calculates profitability cycles** using a temporal window model
7. **Exports** Excel reports to the "Historico operativas" WhatsApp group

---

## How the Pipeline Works

### Phase 1: WhatsApp Connection
- Connect to existing Chrome via CDP on port 9223
- Navigate to target chat
- Poll for new messages containing images

### Phase 2: Image Download
- Open full-screen gallery viewer
- Navigate images with ArrowLeft/ArrowRight keyboard
- Detect active image with `getBoundingClientRect()`
- Download and hash (MD5) each image
- Skip already-processed hashes

### Phase 3: OCR Extraction
- For each image, run: `python3 src/python/extractor.py --image "<path>"`
- Extractor classifies: `list` (Binance history), `detail` (single order), `bank_receipt`
- Routes to appropriate extractor module
- Returns JSON: `{"type": "...", "orders": [...]}`
- Bottom order in screenshot = oldest = sub_index 0 (array reversed after extraction)

### Phase 3.5: Chronological Interpolation
- Orders with OCR timestamps get real timestamps
- Orders without timestamps are mathematically interpolated between neighbors
- Ensures all orders have a `timestamp` field for cycle windowing

### Phase 3.6: Universal Dark-Text Reconciliation
- Runs dark-text OCR (intensity 20-80) on orders with image_path
- Detects "Cancelado" (dark gray) vs "Completado" (white)
- Uses order_number prefix matching for deduplication

### Phase 3.7: Smart Video Dedup
- Score-based selection for duplicate orders
- Keeps order with most complete data (order_number +100, timestamp +50, etc.)
- Critical for video frames where same order appears multiple times

### Phase 3.8: Universal Dark-Text OCR Reprocessing (MODULAR!)
- Re-processes ALL images fresh with dark-text OCR
- Detects Cancelado that was missed in initial OCR or Phase 3.6
- Uses glob matching to find images even without image_path in order data

### Concurrency (NOT YET IMPLEMENTED)
- Current: Sequential OCR (~16s per frame)
- Potential: 4 concurrent processes = ~3.5x speedup
- Implementation in progress: chunked parallel processing

### Phase 4: Save + Reconcile
- Save orders to expediente JSON (`data/expedientes/<sender>/<date>.json`)
- Run `reconcileOrders()` to merge duplicates (uses `isSameRealOrder()` with order_number prefix matching)
- Run `reconcileBankReceipts()` to match bank receipts to Binance orders by fiat_amount
- Run `runCycleApproximation()` to calculate profitability cycles
- Run `computeOperatingStats()` for daily statistics

---

## Cycle Engine — Temporal Window Model

**P2P flow**: You SELL USDT → receive VES → use VES to REBUY USDT.

The engine:
1. Sorts sells chronologically
2. For each sell[i], creates a temporal window: `[sell[i].timestamp, sell[i+1].timestamp)`
3. All buys within that window belong to sell[i]'s cycle
4. Calculates per-order and aggregate profit with commissions

**Commissions**:
- Buy: 0.25% base (+ 0.30% if pago movil)
- Sell: 0.25% base (0% if "directa")
- `effective_sell_price = sell_price × (1 - sell_commission)`
- `effective_buy_price = buy_price × (1 + buy_commission)`
- `profit_per_usdt = effective_sell_price - effective_buy_price`

---

## Order Deduplication — isSameRealOrder()

Orders can appear in multiple screenshots. The dedup logic:
1. If both orders have `order_number`: prefix match (≥15 chars) + same `usdt_amount` (±0.01)
2. Fallback (no order_number): same `order_type` + same `usdt_amount` + same `unit_price` (±1%)

**Why prefix match?** OCR reads the same Binance order number with trailing digit variations:
- `228748160681336750` vs `22874816068133675008` (same order, different OCR reads)

---

## Modular OCR Architecture

```
extractor.py (CLI) → router.py → classify → route to:
├── list_view.py       (Binance P2P history screenshots — 3 orders per image)
├── detail_view.py     (PRD-001: ideal/not-ideal Binance detail screenshots)
├── god_extractor.py   (PRD-003: progressive OCR fallback — last resort)
└── bank_receipt/      (PRD-002: bank receipts — registry pattern, full schema)
    ├── __init__.py    (BANK_EXTRACTORS = {"Banesco": extract_banesco, ...})
    ├── base.py        (finalize_receipt(), build_datetime_iso(), full schema skeleton)
    ├── banesco.py, mercantil.py, bancamiga.py, bnc.py, bdv.py
    └── generic.py     (Fallback for unknown banks)
```

**Adding a new bank**: Create `newbank.py`, add to `BANK_EXTRACTORS` dict. Done.

### Detail View Extraction (PRD-001)
- `detail_view.py` uses `_is_ideal()` to detect screenshot quality
- **Ideal** screenshots: full extraction — commission, total, released USDT, counterparty, status, created_at
- **Not-ideal** screenshots: basic fields only (order_number, type, usdt_amount, unit_price), advanced fields nulled
- Both variants share `_extract_common()` for base fields, then branch to `_extract_ideal()` or `_extract_not_ideal()`

### Bank Receipt Schema (PRD-002)
All bank extractors return a unified schema with ~15 fields:
- `datetime_iso`, `reference_confidence` (high/medium/low), `date_from_whatsapp` (boolean)
- `fiat_amount_note` (e.g., "dark_banner_ocr_failure" for BDV)
- `account_debit`, `account_credit`, `phone_origin`, `phone_dest`
- `bank_origin`, `bank_dest`, `concept`, `cedula_beneficiary`
- All use `finalize_receipt()` and `build_datetime_iso()` from `base.py`

### God Extractor Fallback (PRD-003)
- Activated by `router.py` when specific extractors return all-null primary fields
- Progressive OCR: tries grayscale/inverted × PSM 4/6/11 with early stopping
- Stops as soon as enough data is extracted (2-4 passes typical, ~22s worst case)
- Returns same schema as specific extractors

### Classifier Priority Fix
- `classifier.py` checks Binance-specific patterns FIRST ("detalles de la orden", "historial", "Comprar/Vender USDT")
- THEN checks bank keywords ("banesco", "bnc", "pago movil", etc.)
- This prevents Binance detail views containing "Pago Movil" from being misclassified as bank_receipt

---

## Attachment Pipeline (PRD-004/005/006)

New modules that extend the bot beyond screenshots to handle structured files and videos.

### Attachment Classifier (PRD-006) — `src/skills/attachmentClassifier.js`
Classifies WhatsApp attachments into three tiers:
- **structured**: `.pdf`, `.xlsx`, `.xls`, `.csv`, `.zip` → highest priority
- **video**: `.mp4`, `.mov`, `.avi` → medium priority
- **image**: `.png`, `.jpg`, `.jpeg`, `.webp` → lowest priority (existing OCR path)

Also detects bank source from filename + content preview (first 500 bytes).

### Attachment Router (PRD-006) — `src/skills/attachmentRouter.js`
Priority queue that processes attachments in optimal order:
1. **Structured files** → `parseFile()` from structuredFileParser (PRD-004)
2. **Videos** → `extractVideoFrames()` from videoFrameExtractor (PRD-005)
3. **Images** → existing OCR pipeline (extractor.py)

API: `createAttachmentQueue()` → `queue.add({filePath, filename, mimeType})` → `processQueue(queue)`

### Structured File Parser (PRD-004) — `src/skills/structuredFileParser/`
Parses bank CSV/XLSX and Binance trade history exports:

| Parser | File | Key Quirks |
|--------|------|-----------|
| Banesco CSV | `banescoCSV.js` | "SEP=," header skip, "Bs. -1.234,56" format, commission rows paired by reference |
| Binance CSV/XLSX | `binanceCSV.js` | YY-MM-DD dates (prepend "20"), status filtering (skip Cancelled), works from ZIP |
| Mercantil XLSX | `mercantilXLSX.js` | Skip 8 header rows, NC=Credit/ND=Debit, "000...0" reference = SALDO (skip) |

Shared utilities:
- `dateUtils.js`: date parsing for all three banks + `detectBankFromFilename()`
- `zipHandler.js`: `preExtractZip()` with path traversal security filtering
- `normalizer.js`: unified transaction schema across all parsers

### Video Frame Extractor (PRD-005) — `src/skills/videoFrameExtractor/` + `src/python/video_extractor.py`
Extracts frames from screen recordings for OCR processing using a two-phase FFmpeg architecture:
- **Phase 1 (Freeze Detect)**: Runs `ffmpeg -vf "freezedetect=noise=0.003:duration=0.5"` to find periods where the screen is perfectly stable (user stopped scrolling).
- **Phase 2 (Extraction)**: Computes the midpoint of each freeze and extracts exactly 1 frame using `ffmpeg -ss`.
- This guarantees zero blurry/mid-scroll frames and reduces OCR workload by 75% compared to naive sampling.
- **NO per-frame OCR** — extracted frames go through existing image classification pipeline
- Removed legacy dependencies: `imagehash`, OpenCV. Now runs purely on FFmpeg and subprocesses.

---

## Bank Receipt OCR Quirks

### Banesco (transfer + pago movil)
- Layout: Label on one line, value on next
- Transfer: "DESDE MI CUENTA" → source account
- Pago movil: "NÚMERO CELULAR DE ORIGEN" (accent on ú matters!)
- Detection: "banesco" or "0134"

### Mercantil (transfer + tpago)
- Transfer: "Tu transferencia fue exitosa" — word "mercantil" NEVER appears
- Tpago: "Tu Tpago fue exitoso" — destination bank confuses detect_bank
- Detection: "tpago" or "tu transferencia fue exitosa"

### Bancamiga
- Cleanest OCR. ALL CAPS labels. 2-digit year in date (DD/MM/YY → convert to 4-digit)
- Detection: "bancamiga"

### BNC
- NO DATE in receipt — must use WhatsApp message timestamp
- Reference number heavily garbled by OCR (bold colored digits)
- Detection: word boundary `\bbnc\b`

### BDV (Banco de Venezuela)
- ONLY bank with Label: Value on SAME line
- Amount in dark gradient banner = INVISIBLE to OCR → fiat_amount=null
- Amount must come from matching Binance order's fiat_amount
- Detection: "comprobante de operación" or bank code "0102"

---

## CLI Flags

| Flag | What it does | Time | When to use |
|------|-------------|------|-------------|
| `--force-reprocess` | Re-OCR all images in data/receipts/ | ~15 min | After OCR code changes |
| `--recalculate` | Recalculate cycles on existing orders | ~1 sec | After cycle logic changes |
| (none) | Full bot — connect WhatsApp, poll, process | Continuous | Production mode |

### Before --force-reprocess:
```bash
rm -rf data/expedientes/*
echo '[]' > data/processed_hashes.json
# NEVER delete data/receipts/
node src/orchestrators/accountingBot.js --force-reprocess
```

---

## Phase 3.6: Universal Dark-Text Reconciliation (NEW!)

### The Problem
In Binance P2P UI:
- **"Completado"** is displayed in **WHITE** text
- **"Cancelado"** is displayed in **DARK GRAY** text

When Tesseract OCR reads dark gray text, it often misreads "Cancelado" as:
- "caneelado", "cancelada", "caneelade", etc.

The standard OCR (grayscale) often fails to detect "Cancelado" status.

### The Solution
Two-layer approach:

#### Layer 1: Router.py (during extraction)
- For ALL images, run dual OCR:
  1. Standard grayscale OCR
  2. Dark-text OCR (pixel intensity 20-80 mask)
- Split dark-text into blocks by "Comprar/Vender USDT"
- Detect Cancelado variants: "cancelado", "cancelada", "caneelado", "caneelade"
- Match with orders by position/order_number

#### Layer 2: accountingBot.js (reconciliation phase)
- After all orders are extracted and deduplicated
- For each order with image_path, re-run dark-text OCR
- If dark-text shows Cancelado for that order's usdt_amount → fix status
- This ensures NO order is saved with wrong "Completado" status

### Files Modified
- `src/python/extractors/router.py`: Universal dark-text detection for all images
- `src/orchestrators/accountingBot.js`: Phase 3.6 reconciliation function

---

## Phase 3.7: Smart Video Dedup (NEW!)

When extracting from video frames, the same order appears multiple times across different frames, but each frame may have different fields visible (one has order_number, another has timestamp, etc.).

### Solution: deduplicateByBestData()
Groups orders by usdt_amount, keeps the one with most complete data:

| Field | Score |
|-------|-------|
| order_number | +100 |
| timestamp | +50 |
| counterpart | +30 |
| valid unit_price (>50) | +20 |
| valid fiat_amount (>100) | +20 |
| status=Completado | +10 |
| is_cancelled | -50 |

---

## Phase 3.8: Universal Dark-Text OCR Reprocessing (MODULAR!)

This phase re-processes ALL images with dark-text OCR to detect "Cancelado" that was missed.
This is a MODULAR phase that runs AFTER Phase 3.6, not inline fixes.

### Difference from Phase 3.6
- **Phase 3.6**: Only checks orders with image_path (re-verify existing)
- **Phase 3.8**: Re-process ALL images fresh with dark-text (intensity 20-80) to catch missed Cancelado

### Test Results
- Frame 0364_8.45s: 922.36 Vender → Cancelado ✅
- Frame 1624_35.68s: 3 Compras → Cancelado ✅

### Fix 1-3 (Inline in Phase 3)
These are inline fixes during OCR processing:
- Fix 1: Decimal Points Eaten (divide by 100/1000)
- Fix 2: Price < 50 Recalculation (recalc from fiat/usdt)
- Fix 3: Case-Insensitive Cancelled Check (/cancelad[oa]/i)

---

## Current Data (as of Session 2026-04-21)

| Metric | Value |
|--------|-------|
| Total orders | 67 (62 buys, 4 sells, 1 expense) |
| Images processed | 25 Binance + bank receipts |
| C1 (808.27 USDT) | 101% coverage, 7.52 USDT profit (0.94%) |
| C2 (740.99 USDT) | 100% coverage, 3.95 USDT profit (0.54%) |
| C3 (1000.74 USDT) | 26% coverage, 1.56 USDT profit (0.61%) |
| C4 (160.09 USDT) | 45% coverage, 0.92 USDT profit (1.30%) |
| Total profit | 13.95 USDT / 8,860.82 VES |
| Unassigned buys | 0 |

---

## Known Issues & Pending Work

1. **--force-reprocess needs re-running** with fixed dedup + modular extractors + PRD improvements
2. **Banesco_payment_files** is a multi-transaction LIST (not single receipt) — needs list-mode parser
3. **BDV fiat_amount** always null — dark banner. Acceptable for now.
4. **BNC reference** often garbled — OCR font issue. Best-effort extraction.
5. **Excel exporter** untested — needs validation
6. **fiat_amount on 808 USDT sell** needs code-level fix (OCR puts unit_price in fiat_amount field — doesn't affect profit but breaks bank reconciliation)
7. **Wire attachmentRouter into accountingBot.js** — PRD-006 classifier + router need to be integrated into the main bot polling loop
8. **God Extractor performance** — ~22s per invocation (over 8s budget), acceptable as last-resort fallback
9. **PDF parsers** (Mercantil PDF, Binance PDF) — not implemented, lowest priority per PRD-004
10. **Missing 808 USDT sale** — screenshot was never captured by gallery scanner (only 3 pages scanned)
