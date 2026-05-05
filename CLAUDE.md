# God Analyzer Beta — Agent Instructions

## Project Overview
WhatsApp accounting bot for P2P crypto trading. Reads chat "Registros de ordenes y ciclos", extracts Binance P2P screenshots + bank receipts via OCR, reconciles them, calculates profitability cycles, and exports Excel reports.

## Critical Rules

### Architecture
- **CommonJS + absolute paths**: Uses `require()`, no ESM.
- **Zero AI at runtime**: Bot is 100% deterministic (Node.js, Playwright, Python OCR). No LLM calls.
- **Chrome debug port**: `9223`, connects via CDP.

### Agent Behavior
- **USE SUB-AGENTS** for investigation, research, parallel file reads, OCR debugging, code review. NEVER do sequential research.
- **SAVE TO ENGRAM** after: completing any task, discovering a bug, making an architecture decision, fixing data. Start/end sessions always.
- **STOP OVERENGINEERING**: If user confirms numbers are correct, MOVE ON. Don't fix cosmetic issues unless they affect core functionality.
- **BASELINE BEFORE REFACTOR**: Always capture outputs before refactoring. Compare after.
- **90-MINUTE RESTART RULE**: Bot forces restart every 90 minutes via process.exit(0). PM2 auto-restarts. This prevents memory leaks and Chrome CDP hangs from accumulating.

### Chrome Management

### Financial Engine (DO NOT TOUCH)
- `runCycleApproximation()` and `computeOperatingStats()` are **CONFIRMED CORRECT**.
- Temporal window model: sells sorted chronologically, buys assigned to windows between sell[i] and sell[i+1].
- Commission: 0.25% buy/sell (0% sell if "directa"), +0.30% pago movil on buys only.
- Expenses: any sell < 50 USDT → `is_expense: true`, excluded from cycles.

### OCR Pipeline
- Python extractor (`src/python/extractor.py`) reads ALL 3 orders from every Binance list-view 100% of the time. If orders are missing, bug is in JS dedup, NOT OCR.
- Binance order numbers have OCR trailing digit variations. Prefix match ≥15 chars + same amount = correct dedup.
- `--recalculate` (seconds) for cycle logic changes. `--force-reprocess` (15+ min) only when OCR code changes.
- Adding a new bank extractor = create file in `src/python/extractors/bank_receipt/` + add entry to `BANK_EXTRACTORS` registry in `__init__.py`.
- **classifier.py** checks Binance-specific patterns ("detalles de la orden", "historial", "Comprar/Vender USDT") BEFORE bank keywords to avoid misclassifying Binance detail views containing "Pago Movil" as bank_receipt.
- **detail_view.py** (PRD-001) uses `_is_ideal()` to detect ideal vs not-ideal screenshots. Ideal = full data extraction including commission, total, released, counterparty. Not-ideal = basic fields only with nulled advanced fields.
- **god_extractor.py** (PRD-003) is a last-resort fallback (~22s/invocation). Progressive OCR: tries grayscale/inverted × PSM 4/6/11 with early stopping. Activated when specific extractors return all-null primary fields.
- **Bank extractors** (PRD-002) all return full schema: `datetime_iso`, `reference_confidence`, `date_from_whatsapp`, `fiat_amount_note`, `account_debit/credit`, `phone_origin/dest`, `bank_origin/dest`, `concept`, `cedula_beneficiary`. Use `finalize_receipt()` + `build_datetime_iso()` from `base.py`.

### Universal Dark-Text Cancelado Detection (NEW!)
- In Binance P2P UI: "Completado" = WHITE text, "Cancelado" = DARK GRAY text
- Tesseract misreads dark gray as: "caneelado", "cancelada", "caneelade"
- **router.py** runs dual OCR: standard + dark-text (intensity 20-80 mask)
- Detects variants: cancelado, cancelada, caneelado, caneelade
- **accountingBot.js** has modular phases:
  - Phase 3.6: reconcileCanceladoStatus() - dark-text recheck for orders with image_path
  - Phase 3.8: reprocessOrdersForCanceledStatus() - MODULAR re-process ALL images fresh

### Attachment Pipeline (PRD-004/005/006)
- **attachmentClassifier.js** (PRD-006): classifies files by extension/MIME into `structured`/`image`/`video`. Detects bank from filename + content preview.
- **attachmentRouter.js** (PRD-006): priority queue (structured→video→image). Routes to correct engine: structured→`parseFile()`, video→`extractVideoFrames()`, image→existing OCR pipeline.
- **structuredFileParser/** (PRD-004): Parses Banesco CSV (commission pairing, "SEP=," skip), Binance CSV/XLSX (YY-MM-DD dates, status filtering), Mercantil XLSX (skip 8 header rows, NC/ND logic). ZIP auto-extraction with security filtering.
- **videoFrameExtractor/** (PRD-005): Extracts frames from screen recordings using FFmpeg `freezedetect`. Identifies static screens (midpoints) and skips mid-scroll blurry frames completely. Reduces OCR workload by 75%. Removed OpenCV/imagehash.

### Image Processing
- Each Binance screenshot: 3 orders stacked vertically (bottom = oldest = sub_index 0).
- Array is reversed (`reverse()`) after OCR extraction.
- Chronological interpolation (Phase 3.5): orders without OCR timestamps are interpolated between neighbors.
- Date regex: `(\d{2})[\/\-](\d{2}) (\d{2}):(\d{2}):(\d{2})` for Binance format. Year = `new Date().getFullYear()`.

### CLI Flags
- `--force-reprocess`: Skips WhatsApp/gallery phases, re-OCRs all images in `data/receipts/`. Always clear `data/expedientes/*` and reset `data/processed_hashes.json` to `[]` first. NEVER delete `data/receipts/`.
- `--recalculate`: Recalculates cycles + stats on existing orders without OCR. Fast iteration.
- `--check-cancelled`: Runs Phase 3.8 on existing orders to detect Cancelado with dark-text OCR. No re-OCR of images.

### Cleanup
- Use `src/skills/dataCleaner.js` (DataCleanerSkill) for clean reset:
  - `nukeAll()` - removes receipts/*, expediente/*, processed_hashes.json, exports/*.xlsx
  - Line 30-31: Resets hashes to `[]`

## File Structure

```
src/
├── orchestrators/
│   └── accountingBot.js          # Main bot — polling, gallery scanner, phases, CLI entry
├── python/
│   ├── extractor.py              # Thin CLI (~32 lines, same contract for accountingBot.js)
│   ├── utils.py                  # parse_spanish_number, detect_bank, KNOWN_BANKS
│   ├── ocr.py                    # ocr_grayscale, validate_screenshot
│   ├── classifier.py             # detect_image_type (list/detail/bank_receipt) — Binance checks BEFORE bank keywords
│   ├── video_extractor.py        # PRD-005: frame sampling, phash dedup, sharpness gate
│   └── extractors/
│       ├── router.py             # extract_data() orchestrator + God Extractor fallback (PRD-003)
│       ├── list_view.py          # Binance P2P list screenshots
│       ├── detail_view.py        # PRD-001: ideal/not-ideal routing with _is_ideal() detection
│       ├── god_extractor.py      # PRD-003: progressive OCR fallback (grayscale/inverted × PSM 4/6/11)
│       └── bank_receipt/
│           ├── __init__.py       # Dispatcher + BANK_EXTRACTORS registry
│           ├── base.py           # PRD-002: full schema skeleton, finalize_receipt(), build_datetime_iso()
│           ├── banesco.py        # Banesco transfer + pago movil (PRD-002 schema)
│           ├── mercantil.py      # Mercantil transfer + tpago (PRD-002 schema)
│           ├── bancamiga.py      # Bancamiga transfer (PRD-002 schema)
│           ├── bnc.py            # BNC transfer — no date in receipt (PRD-002 schema)
│           ├── bdv.py            # BDV transfer — amount invisible, dark banner (PRD-002 schema)
│           └── generic.py        # Fallback for unknown banks (PRD-002 schema)
├── skills/
│   ├── excelExporter.js          # .xlsx report generator
│   ├── logger.js                 # Logger utility
│   ├── attachmentClassifier.js   # PRD-006: classifyAttachment(), detectBankFromFile()
│   ├── attachmentRouter.js       # PRD-006: priority queue (structured→video→image), routeAttachment()
│   ├── structuredFileParser/     # PRD-004: CSV/XLSX/ZIP parsers
│   │   ├── index.js              # Entry point: parseFile() with ZIP routing
│   │   ├── dateUtils.js          # adjustBanescoDate(), parseVenezuelanDate(), parseBinanceDate()
│   │   ├── zipHandler.js         # preExtractZip() with security filtering
│   │   ├── banescoCSV.js         # Banesco CSV parser with commission pairing
│   │   ├── binanceCSV.js         # Binance CSV/XLSX parser with status filtering
│   │   ├── mercantilXLSX.js      # Mercantil XLSX parser (skip 8 header rows)
│   │   └── normalizer.js         # Unified transaction schema normalizer
│   └── videoFrameExtractor/      # PRD-005: video → image frames
│       └── index.js              # JS wrapper calling video_extractor.py via subprocess
data/
├── expedientes/                  # Per-sender daily JSON files
├── receipts/                     # Downloaded .png images (NEVER delete)
├── processed_hashes.json         # MD5 hashes of processed images
├── testing_ocr_images/           # Test images for OCR validation
└── config/settings.json          # Bot settings (chat names, own name)
```

## Current Data State
- 67 orders (62 buys, 4 sells, 1 expense of 6.52 USDT)
- 4 cycles: C1=808.27 (101%), C2=740.99 (100%), C3=1000.74 (26%), C4=160.09 (45%)
- Total profit: 13.95 USDT / 8,860.82 VES
- Pending: run --force-reprocess with fixed dedup + modular extractors

## Bank Receipt Patterns

| Bank | Detection Keywords | Layout | Amount Readable | Notes |
|------|-------------------|--------|----------------|-------|
| Banesco | "banesco", "0134" | Label line → value next line | ✅ | Pago movil: "número" has accent ú |
| Mercantil | "tpago", "tu transferencia fue exitosa" | Label → value next line | ✅ | Word "mercantil" NEVER in OCR |
| Bancamiga | "bancamiga" | ALL CAPS label → value next | ✅ | 2-digit year (DD/MM/YY) |
| BNC | word boundary "bnc" | Label → value next line | ✅ | NO date. Reference garbled |
| BDV | "comprobante de operación", "0102" | Label: Value SAME line | ❌ dark banner | Amount from Binance order matching |
