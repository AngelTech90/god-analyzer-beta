# PRD-004 — Structured File Parser Engine (PDF, CSV, XLSX)
**Separated Engine | God Analyzer Beta**

---

## 1. Purpose

Process structured financial documents (PDF bank statements, CSV bank exports, XLSX bank/Binance exports) and produce the **same normalized transaction schema** that the OCR receipt pipeline produces. This engine is completely separate from the image OCR pipeline — it handles files, not screenshots.

This is a standalone Node.js module. It does not modify any existing bot logic.

---

## 2. Supported File Types & Sources

| Format | Source | File Evidence |
|--------|--------|---------------|
| `.pdf` | Mercantil bank statement | `Detalle_de_cuenta_001762180529.pdf` |
| `.xlsx` | Mercantil bank statement | `Detalle_de_cuenta_01050762691762180529.xlsx` |
| `.csv` | Banesco bank statement | `Cuenta_Corriente_xxxx2414_-_2026-04__ABRIL__en_20260419-055842.csv` |
| `.csv` (zipped) | Binance C2C order history | `Binance-Historial-de-órdenes-C2C-*.zip` (contains CSV) |
| `.pdf` | Binance C2C order history | `Binance-Historial-de-órdenes-C2C-*.pdf` |
| `.xlsx` | Binance C2C order history | `Binance-Historial-de-órdenes-C2C-*.xlsx` |
| `.zip` | Container for any of the above | Pre-extract, validate content type, then route |

---

## 3. ZIP Pre-Extraction Protocol

Before parsing, all `.zip` files must be inspected:

```javascript
// src/skills/structuredFileParser/zipHandler.js
function preExtractZip(zipPath) {
  // 1. List zip contents without extracting
  // 2. For each entry, check extension: .pdf, .xlsx, .csv, .docx
  // 3. If only 1 file: extract to temp dir, return {path, type}
  // 4. If multiple files: extract all, return array of {path, type}
  // 5. If unknown extension: log warning, skip
  // NEVER extract .exe, .js, .sh, or any executable
}
```

Supported inner types: `pdf`, `xlsx`, `csv`. Anything else → log and skip.

---

## 4. Banesco CSV Parser

### 4.1 File Structure

```
SEP=,                          ← Excel separator hint (skip)
FECHA,REFERENCIA,DESCRIPCION,MONTO
"01/04/2026","60918083549","TRF.OB 0105 V031762830 ANGELAUGUSTOMOLIN 2414","Bs. -100,00"
"01/04/2026","60918083549","COM. TRF. CR.INM.OB","Bs. -2,00"
```

- Encoding: UTF-8 with BOM possible
- Separator: `,`
- Date format: `DD/MM/YYYY`
- Amount format: `Bs. -1.234,56` (dot=thousand, comma=decimal, sign prefix)

### 4.2 Critical Date Adjustment Rule

**If any transaction date is `20/04/2026` (April 20), set it back to `19/04/2026` (April 19).**

Banesco CSV exports dated 04/20/2026 contain same-day transactions that actually occurred on 04/19. This is a known Banesco export timezone/cutoff artifact.

```javascript
function adjustBanescoDate(dateStr) {
  if (dateStr === '20/04/2026') return '19/04/2026';
  return dateStr;
}
```

### 4.3 Transaction Pairing

Banesco emits paired rows for operations with commissions:
```
"06/04/2026","60960394959","PAGO MOVIL CCE","Bs. -500.260,00"
"06/04/2026","60960394959","COM. PAGO MOVIL CCE","Bs. -1.500,78"
```
Same reference number = same operation. **Pair them**: sum the amounts for `total_debit`, keep the main row as primary, store commission in `commission_ves`.

Detection: `DESCRIPCION` starts with `"COM. "` → it's a commission row for the previous transaction.

### 4.4 Transaction Type Detection

| DESCRIPCION pattern | `tx_type` | `direction` |
|---------------------|-----------|-------------|
| `PAGO MOVIL CCE` | `pago_movil` | `debit` |
| `Banesco Pago Movil` | `pago_movil` | debit if negative, credit if positive |
| `TRF.MB` | `transfer_interbank` | debit if negative, credit if positive |
| `TRF.OB` | `transfer_own_bank` | debit |
| `COM. ` | `commission` | debit |
| `MOVISTAR`, `DIGITEL` | `utility_payment` | debit |
| `TRANS.CTAS. A TERCEROS` | `transfer_own_bank` | credit |

### 4.5 Output Per Row

```json
{
  "source": "banesco_csv",
  "bank": "banesco",
  "date": "2026-04-06",
  "reference": "60960394959",
  "description": "PAGO MOVIL CCE",
  "tx_type": "pago_movil",
  "direction": "debit",
  "amount_ves": 500260.00,
  "commission_ves": 1500.78,
  "total_debit_ves": 501760.78,
  "is_commission_row": false,
  "raw_amount_str": "Bs. -500.260,00"
}
```

---

## 5. Mercantil XLSX Parser

### 5.1 File Structure

Row layout (0-indexed):
- Rows 0–7: metadata header (account number, balances) — skip
- Row 8: column headers `['Tipo', 'Fecha', 'Referencia', 'Descripción', 'Monto Bs.']`
- Row 9+: transaction data

```
('NC', '20/04/2026', '000000000000000', 'SALDO FINAL', 25.22)
('ND', '16/04/2026', '000010723337263', 'COMISION POR TRANSFERENCIA DE FONDOS', '-12')
```

- `NC` = Credit (Nota de Crédito)
- `ND` = Debit (Nota de Débito)
- Reference `000000000000000` = system entry (Saldo Inicial/Final) — skip these
- Amounts are floats (already parsed, no "Bs." prefix)
- Date format: `DD/MM/YYYY` string

### 5.2 Transaction Type Mapping

| Descripción | `tx_type` |
|-------------|-----------|
| `PAGO A TERCEROS VIA INTERNET` | `transfer_interbank` |
| `CREDITO INMEDIATO CAMARA DE COMPENSACION` | `transfer_received` |
| `PAGO MOVIL INTERBANCARIO` | `pago_movil` |
| `PAGO MOVIL COMERCIO-PERSONA INTERB.` | `pago_movil` |
| `COMISION POR TRANSFERENCIA DE FONDOS` | `commission` |
| `COMISION PAGO MOVIL INTERBANCARIO` | `commission` |
| `PAGO ESPECIAL` | `utility_payment` |
| `SALDO INICIAL` / `SALDO FINAL` | skip |

### 5.3 Output Per Row

```json
{
  "source": "mercantil_xlsx",
  "bank": "mercantil",
  "tipo": "ND",
  "date": "2026-04-07",
  "reference": "000025540971202",
  "description": "PAGO A TERCEROS VIA INTERNET",
  "tx_type": "transfer_interbank",
  "direction": "debit",
  "amount_ves": 38690.00
}
```

---

## 6. Mercantil PDF Parser

### 6.1 Source

`Detalle_de_cuenta_001762180529.pdf` — same data as XLSX but in PDF form.

### 6.2 Extraction Strategy

Use `pdfplumber` (Python) or `pdf-parse` (Node.js) to extract text. The PDF is text-based (not scanned), so direct text extraction works.

Table structure: 4 columns — `Fecha | Referencia | Descripción | Monto (Bs)`

Each row starts with a `+` (credit) or `−` (debit) indicator icon, followed by date.

Parse pattern:
```javascript
// Each transaction line format:
// [+/-] DD/MM/YYYY    REFERENCE    DESCRIPTION    AMOUNT
const linePattern = /^([+\-⊕⊖])\s+(\d{2}\/\d{2}\/\d{4})\s+(\d+)\s+(.+?)\s+([\-]?[\d\.,]+)$/
```

Apply same tx_type mapping as XLSX parser.

---

## 7. Binance CSV/XLSX/PDF Parser

### 7.1 Column Schema (CSV from ZIP)

```
Número de Pedido, Tipo de orden, Activo, Tipo de Fiat, Precio Total,
Precio, Cantidad, Tipo de cambio, Tarifa de creador, Comisión de tomador,
Contraparte, Estado, Hora de creación
```

- Date format: `26-04-06 17:35:02` (YY-MM-DD HH:MM:SS) → convert to `2026-04-06T17:35:02`
- `Tipo de orden`: `Buy` / `Sell`
- `Estado`: `Completed` / `Cancelled` / `System cancelled`
- Amounts: dot as decimal separator (already float-compatible)

### 7.2 Filtering Rules

- Skip rows where `Estado` is `Cancelled` or `System cancelled`
- Only process `Activo = USDT` and `Tipo de Fiat = VES`

### 7.3 Output Per Row

```json
{
  "source": "binance_csv",
  "order_number": "22874584938146082816",
  "order_type": "sell",
  "asset": "USDT",
  "fiat_type": "VES",
  "fiat_amount": 515000.0,
  "unit_price": 638.75,
  "usdt_amount": 806.26,
  "commission_usdt": 2.01,
  "counterparty": "AYAG",
  "status": "completed",
  "created_at": "2026-04-06T17:35:02"
}
```

### 7.4 XLSX Variant

Same columns as CSV. Use `xlsx` npm package or `openpyxl` in Python. Skip header row detection — first data row has column names identical to CSV.

### 7.5 PDF Variant

Use `pdfplumber` to extract the table. Binance PDF has 7 pages with consistent column layout. Column headers appear on page 1 only; pages 2–7 continue data rows.

---

## 8. Module Architecture

```
src/skills/structuredFileParser/
  index.js              ← Entry point: parseFile(filePath) -> {records[], meta}
  zipHandler.js         ← ZIP pre-extraction and type detection
  banescoCSV.js         ← Banesco CSV parser
  mercantilXLSX.js      ← Mercantil XLSX parser
  mercantilPDF.js       ← Mercantil PDF parser (delegates to Python)
  binanceCSV.js         ← Binance CSV parser
  binanceXLSX.js        ← Binance XLSX parser
  binancePDF.js         ← Binance PDF parser (delegates to Python)
  normalizer.js         ← Converts any source output to unified schema
  dateUtils.js          ← adjustBanescoDate(), parseVenezuelanDate(), etc.
```

**Integration with bot**: `accountingBot.js` calls `parseFile()` when it detects a structured file attachment (not an image). The resulting records feed the same reconciliation pipeline as OCR receipts. **Do not modify reconciliation logic** — only provide normalized records in the expected schema.

---

## 9. Bank Identification from Filename

The module should identify the bank from the filename when possible:

```javascript
function detectBankFromFilename(filename) {
  const f = filename.toLowerCase();
  if (f.includes('mercantil') || f.includes('detalle_de_cuenta')) return 'mercantil';
  if (f.includes('banesco') || f.includes('cuenta_corriente')) return 'banesco';
  if (f.includes('binance')) return 'binance';
  if (f.includes('bnc')) return 'bnc';
  if (f.includes('bdv') || f.includes('venezuela')) return 'bdv';
  return 'unknown';
}
```

---

## 10. Error Handling

- Malformed rows: log warning, skip row, continue
- Missing columns: throw descriptive error with filename and detected columns
- Empty file: return `{records: [], meta: {row_count: 0, skipped: 0, warnings: []}}`
- Unsupported file type inside ZIP: log and skip, do not throw

---

## 11. Agent Instructions

```
TASK: Build src/skills/structuredFileParser/ as a new, isolated module
PRIORITY ORDER:
  1. banescoCSV.js — highest value, most transactions
  2. binanceCSV.js — enables bulk import without screenshotting
  3. mercantilXLSX.js — clean structured data
  4. zipHandler.js — needed for Binance zip delivery
  5. mercantilPDF.js + binancePDF.js — lowest priority, use Python subprocess

CONSTRAINTS:
  - Do NOT import from or modify accountingBot.js
  - Do NOT modify any OCR pipeline files
  - Do NOT modify cycle/stats logic
  - Each parser is independently testable with: node src/skills/structuredFileParser/banescoCSV.js <file>
  - Apply adjustBanescoDate() for ALL Banesco CSV dates
  - Binance: skip Cancelled/System cancelled rows
  - Output must be an array of normalized records; caller handles reconciliation

TEST VERIFICATION:
  - Banesco CSV: should produce ~143 transaction records (145 rows - 2 header rows)
  - Mercantil XLSX: should produce ~28 transaction records (skip SALDO rows and ref 000000000000000)
  - Binance CSV from ZIP: should produce ~76 records total, ~67 after filtering cancelled
```
