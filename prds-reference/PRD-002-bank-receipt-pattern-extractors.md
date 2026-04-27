# PRD-002 — Bank Receipt Pattern Extractors (Bancamiga, Banesco, Mercantil, BNC, BDV)
**Pattern Module | OCR Engine Expansion | God Analyzer Beta**

---

## 1. Purpose

Provide position-aware, bank-specific receipt extractors for all 5 Venezuelan banks observed in the WhatsApp chat. Each bank has a visually distinct receipt layout with consistent label positions. Pattern modules eliminate reliance on generic search and dramatically improve parse reliability.

**Architecture rule**: One file per bank in `src/python/extractors/bank_receipt/`. Adding a new bank = create file + add 1 entry to `BANK_EXTRACTORS` registry in `__init__.py`. Never put bank logic in `generic.py`.

---

## 2. Bank Detection Summary

Detection must happen in `utils.py → detect_bank()` **before** any extraction. Priority order:

| Priority | Bank | Detection Signal |
|----------|------|-----------------|
| 1 | **Bancamiga** | `"bancamiga"` in OCR text |
| 2 | **BNC** | `"bnc"` in OCR text OR `"banco nacional de credito"` |
| 3 | **Mercantil** | `"tpago"` OR `"tu transferencia fue exitosa"` (NOT `"mercantil"` — that word never appears in OCR) |
| 4 | **BDV** | `"banco de venezuela"` OR `"bdv"` |
| 5 | **Banesco** | `"banesco"` OR `"operacion exitosa"` OR `"número de referencia"` with dark background layout |
| 6 | **Generic** | Fallback if none of the above match |

---

## 3. Bank-by-Bank Field Maps

### 3.1 Bancamiga (`bancamiga.py`)

**Visual**: White background, ALL CAPS blue labels, green values, Bancamiga Suite header.

**Reference image**: `Bancamiga_bank_transfer.jpeg`

```
[App header: "Bancamiga Suite"]
Transacción procesada

NUMERO DE REFERENCIA:
723841995

MONTO DE LA OPERACIÓN:
Bs. 61.673,07

CI /RIF BENEFICIARIO:
V-25237273

CUENTA A DEBITAR:
0172****4612

CUENTA A ACREDITAR:
0172****8337

FECHA:
17/04/26 02:58 am

CONCEPTO:
z
```

**Field extraction:**

| Field | Label | Regex | Notes |
|-------|-------|-------|-------|
| `reference` | `NUMERO DE REFERENCIA:` | `r'NUMERO\s+DE\s+REFERENCIA:\s*\n?(\d+)'` | Clean 9-digit number |
| `fiat_amount` | `MONTO DE LA OPERACIÓN:` | `r'MONTO\s+DE\s+LA\s+OPERACI[OÓ]N:\s*\n?Bs[\.\s]*([0-9][0-9\.,]+)'` | Parse VES with `.` thousand, `,` decimal |
| `cedula_beneficiary` | `CI /RIF BENEFICIARIO:` | `r'CI\s*/?\s*RIF\s+BENEFICIARIO:\s*\n?([VEJvej]-?\d+)'` | |
| `account_debit` | `CUENTA A DEBITAR:` | `r'CUENTA\s+A\s+DEBITAR:\s*\n?(\d{4}\*+\d{4})'` | |
| `account_credit` | `CUENTA A ACREDITAR:` | `r'CUENTA\s+A\s+ACREDITAR:\s*\n?(\d{4}\*+\d{4})'` | |
| `date` | `FECHA:` | `r'FECHA:\s*\n?(\d{2}/\d{2}/\d{2})\s+(\d{2}:\d{2})\s*(am\|pm)'` | **2-digit year → prepend "20"** |
| `concept` | `CONCEPTO:` | `r'CONCEPTO:\s*\n?(.+?)(?:\n\|$)'` | May be single char "z" |

**Date normalization**: `17/04/26` → parse as DD/MM/YY → convert to `2026-04-17T02:58:00`.

---

### 3.2 Banesco Pago Móvil (`banesco.py` — `is_pago_movil=True` variant)

**Visual**: Dark gray background, white/teal text, `¡Operación Exitosa!` header.

**Reference image**: `Banesco_pago_movil.png`

```
[Green checkmark icon]
¡Operación Exitosa!
─────────────────────

NÚMERO DE REFERENCIA
060971853336

FECHA
07/04/2026 10:45AM

NÚMERO CELULAR DE ORIGEN
04**-***1814

NÚMERO CELULAR DE DESTINO
0424-5456957

IDENTIFICACIÓN RECEPTOR
V-5958728

BANCO EMISOR
BANESCO BANCO UNIVERSAL S.A.C.A.

BANCO RECEPTOR
BANCO DE VENEZUELA

MONTO DE LA OPERACIÓN
Bs. 15.527,89

CONCEPTO
pago
```

**Field extraction:**

| Field | Label | Regex | Notes |
|-------|-------|-------|-------|
| `reference` | `NÚMERO DE REFERENCIA` | `r'N[ÚU]MERO\s+DE\s+REFERENCIA\s*\n(\d+)'` | Accent ú required |
| `date` | `FECHA` | `r'FECHA\s*\n(\d{2}/\d{2}/\d{4})\s+(\d{1,2}:\d{2}(?:AM\|PM))'` | Full 4-digit year |
| `phone_origin` | `NÚMERO CELULAR DE ORIGEN` | `r'ORIGEN\s*\n([\d\*\-]+)'` | May be masked |
| `phone_dest` | `NÚMERO CELULAR DE DESTINO` | `r'DESTINO\s*\n([\d\-]+)'` | Full number |
| `cedula_receptor` | `IDENTIFICACIÓN RECEPTOR` | `r'IDENTIFICACI[OÓ]N\s+RECEPTOR\s*\n([VEJvej]-?\d+)'` | |
| `bank_origin` | `BANCO EMISOR` | `r'BANCO\s+EMISOR\s*\n(.+?)(?:\n\|$)'` | |
| `bank_dest` | `BANCO RECEPTOR` | `r'BANCO\s+RECEPTOR\s*\n(.+?)(?:\n\|$)'` | |
| `fiat_amount` | `MONTO DE LA OPERACIÓN` | `r'MONTO\s+DE\s+LA\s+OPERACI[OÓ]N\s*\nBs[\.\s]*([0-9][0-9\.,]+)'` | |
| `concept` | `CONCEPTO` | `r'CONCEPTO\s*\n(.+?)(?:\n\|$)'` | |

**is_pago_movil detection**: Presence of `NÚMERO CELULAR DE ORIGEN` or `NÚMERO CELULAR DE DESTINO` labels.

---

### 3.3 Banesco Transfer (`banesco.py` — transfer variant)

**Visual**: Same dark background as PM. Layout uses column-style with label on one line, value below.

Detected by: `"DESDE MI CUENTA"` or `"CUENTA ORIGEN"` in text instead of celular fields.

*(Implement in same `banesco.py` file — route on `is_pago_movil` flag)*

---

### 3.4 Mercantil Transfer (`mercantil.py`)

**Visual**: White background, blue gradient header with checkmark, `¡Listo!` title, Mercantil logo bottom-right.

**Reference image**: `Mercantil_bank_transfer.png`

```
[Blue gradient top section with ✓]
¡Listo!
Tu transferencia fue exitosa
─────────────────────
Monto (Bs.):
38.690,00

Nro. de referencia:     [copy icon]
0025540971202

Fecha y hora de envío:
07/04/2026 a las 8:15:52 AM

Cuenta origen:
Cta. Corriente *0529  - Angel Molina

Cuenta destino:
V20956197 *6906

Concepto:
pago

                    Mercantil [logo]
```

**Field extraction:**

| Field | Label | Regex | Notes |
|-------|-------|-------|-------|
| `fiat_amount` | `Monto (Bs.):` | `r'Monto\s*\(Bs\.\):\s*\n?([0-9][0-9\.,]+)'` | |
| `reference` | `Nro. de referencia:` | `r'Nro\.\s+de\s+referencia:\s*\n?(\d+)'` | |
| `date` | `Fecha y hora de envío:` | `r'Fecha\s+y\s+hora\s+de\s+env[íi]o:\s*\n?(\d{2}/\d{2}/\d{4})\s+a\s+las\s+(\d{1,2}:\d{2}:\d{2}\s+[APap][Mm])'` | |
| `account_origin` | `Cuenta origen:` | `r'Cuenta\s+origen:\s*\n?(.+?)(?:\n\|$)'` | Contains account number + name |
| `account_dest` | `Cuenta destino:` | `r'Cuenta\s+destino:\s*\n?(.+?)(?:\n\|$)'` | May contain cedula + masked account |
| `concept` | `Concepto:` | `r'Concepto:\s*\n?(.+?)(?:\n\|$)'` | |

**Bank detection override**: `"tu transferencia fue exitosa"` (case-insensitive) is the primary Mercantil signal.

---

### 3.5 BNC Transfer (`bnc.py`)

**Visual**: White background, bold black labels (`Cuenta debitada:`, `Monto:`), BNC logo/colors, embedded screenshot popup in bottom-right corner.

**Reference image**: `BNC_bank_transfer.jpeg`

```
[Green ✓] Su transferencia ha sido
          Ejecutada exitosamente

Cuenta debitada:
  Cta. Corriente BNC: ***4752

Cuenta abonada:
  Cta. Corriente BNC: ***1728 PEREZ BLANCO PEDRO SABAS

Monto:
  Bs. 18.300,00

Concepto:
  Transferencia a Terceros BNC

Comisión:
  Bs. 0,00

Total:
  Bs. 18.300,00

Referencia:
  085619932   [copy icon]

Saldo actual cta. debitada:
  [balance]
```

**Field extraction:**

| Field | Label | Regex | Notes |
|-------|-------|-------|-------|
| `account_debit` | `Cuenta debitada:` | `r'Cuenta\s+debitada:\s*\n\s*Cta\.?\s+Corriente\s+BNC:\s*(\*+\d+)'` | |
| `account_credit` | `Cuenta abonada:` | `r'Cuenta\s+abonada:\s*\n\s*Cta\.?\s+Corriente\s+BNC:\s*(\*+\d+\s+.+?)(?:\n\|$)'` | Includes beneficiary name |
| `fiat_amount` | `Monto:` | `r'Monto:\s*\n\s*Bs[\.\s]*([0-9][0-9\.,]+)'` | Use first occurrence (not Total) |
| `reference` | `Referencia:` | `r'Referencia:\s*\n\s*(\d+)'` | OCR often garbles — best-effort |
| `concept` | `Concepto:` | `r'Concepto:\s*\n\s*(.+?)(?:\n\|$)'` | |

**Critical limitations**:
- **No date field** in BNC receipt format. `date` must come from WhatsApp message timestamp provided by JS layer.
- Reference number is frequently garbled by OCR (copy icon interferes). Store best-effort; flag `reference_confidence: "low"` if < 6 digits.

---

### 3.6 BDV Transfer (`bdv.py`)

**Visual**: Blue gradient banner at top containing amount (white text on dark gradient — OCR often fails), white body below.

**Critical known issue**: `fiat_amount` is in the blue gradient banner with white text. Tesseract reliably misses this. Set `fiat_amount = null` and `fiat_amount_note: "dark_banner_ocr_failure"`. Amount will come from matched Binance order.

**Field extraction targets** (from white body section):

| Field | Label | Regex | Notes |
|-------|-------|-------|-------|
| `reference` | `Referencia:` or `Nro. de Referencia:` | `r'[Rr]eferencia[:\s]+(\d+)'` | |
| `date` | `Fecha:` | `r'[Ff]echa[:\s]+(\d{2}/\d{2}/\d{4})'` | |
| `account_origin` | `Origen:` or `Cuenta Origen:` | `r'[Oo]rigen[:\s]+(.+?)(?:\n\|$)'` | |
| `cedula_dest` | `Cédula / RIF:` | `r'C[eé]dula\s*/\s*RIF[:\s]+([VEJvej]-?\d+)'` | |
| `concept` | `Concepto:` | `r'[Cc]oncepto[:\s]+(.+?)(?:\n\|$)'` | |

---

## 4. Shared Base Utilities (`base.py`)

All bank extractors must call these shared helpers, never reimplement:

```python
make_receipt_skeleton()      # returns dict with all fields = null
parse_receipt_date(text, fmt) # handles DD/MM/YY and DD/MM/YYYY
parse_receipt_time(text)     # normalizes to HH:MM:SS
parse_reference(text, label) # extracts reference number after label
parse_cedula(text)           # extracts V/E/J + digits
parse_amount_bs(text, label) # extracts Bs. amount after label, calls parse_spanish_number()
parse_amount_fallback(text)  # last-resort: find any "Bs. XXXX" pattern
```

---

## 5. Output Schema (all banks)

```json
{
  "image_type": "bank_receipt",
  "bank": "bancamiga | banesco | mercantil | bnc | bdv | generic",
  "is_pago_movil": false,
  "reference": "723841995",
  "reference_confidence": "high | low",
  "fiat_amount": 61673.07,
  "fiat_amount_note": null,
  "date": "2026-04-17",
  "time": "02:58:00",
  "datetime_iso": "2026-04-17T02:58:00",
  "date_from_whatsapp": false,
  "account_debit": "0172****4612",
  "account_credit": "0172****8337",
  "cedula_beneficiary": "V-25237273",
  "concept": "z",
  "bank_origin": null,
  "bank_dest": null,
  "phone_origin": null,
  "phone_dest": null
}
```

---

## 6. Multi-Transaction List Views (OUT OF SCOPE)

`Banesco_payment_files.png` and `Banesco_payment_history.png` are **multi-transaction list views**, not single receipts. These require a separate list-receipt parser. **Skip for now** — these are deferred. The existing `bank_receipt/` modules must not attempt to parse them; classifier should return `"bank_receipt_list"` and router should log a warning and skip.

---

## 7. Testing Reference

| Image | Expected bank | Key assertion |
|-------|--------------|---------------|
| `Bancamiga_bank_transfer.jpeg` | `bancamiga` | `reference="723841995"`, `fiat_amount=61673.07`, `date="2026-04-17"` |
| `Banesco_pago_movil.png` | `banesco`, `is_pago_movil=true` | `reference="060971853336"`, `fiat_amount=15527.89`, `phone_dest="0424-5456957"` |
| `Mercantil_bank_transfer.png` | `mercantil` | `reference="0025540971202"`, `fiat_amount=38690.00` |
| `BNC_bank_transfer.jpeg` | `bnc` | `fiat_amount=18300.00`, `date_from_whatsapp=true` |

---

## 8. Agent Instructions

```
TASK: Verify and extend src/python/extractors/bank_receipt/ modules
- Read each bank file and cross-check regex patterns against the field maps in this PRD
- For Bancamiga: confirm 2-digit year conversion is implemented
- For Banesco PM: confirm accent-aware regex for NÚMERO (ú)
- For Mercantil: confirm detection via "tu transferencia fue exitosa" not "mercantil"
- For BNC: confirm date_from_whatsapp=true flag when no date field found
- For BDV: confirm fiat_amount=null with fiat_amount_note set
- Run all 4 test images and compare output to expected values above
- Do NOT modify list_view.py, detail_view.py, router.py, classifier.py, or accountingBot.js
- Do NOT change any output fields that accountingBot.js already consumes
```
