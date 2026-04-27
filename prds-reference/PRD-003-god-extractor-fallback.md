# PRD-003 — God Extractor (Last-Resort Fallback)
**Pattern Module | OCR Engine Expansion | God Analyzer Beta**

---

## 1. Purpose

The God Extractor is the **final fallback** when no specific pattern module can classify or extract data from an image. It uses aggressive, position-agnostic OCR strategies to extract whatever data the known modules already extract — it never invents new fields. Its output schema is identical to the existing schemas; only its extraction method differs.

**Trigger condition**: `classifier.py` returns `"unknown"` OR all pattern modules return empty/null for all primary fields.

---

## 2. Philosophy

> "Extract what we already know how to extract, but use every tool available."

The God Extractor does **not** attempt to understand new data types. It only hunts for the same fields the pattern modules extract:
- Order numbers (18-21 digit strings)
- USDT amounts (decimal numbers near "USDT")
- VES amounts (decimal numbers near "Bs.")
- References (6-12 digit strings near "referencia")
- Dates (DD/MM/YYYY or YYYY-MM-DD patterns)
- Times (HH:MM:SS patterns)
- Cedulas (V/E/J + digits)
- Phone numbers (04XX format)

---

## 3. Extraction Strategy Pipeline

The God Extractor runs strategies **in sequence**, stopping when it has enough confidence (≥3 primary fields populated):

### Stage 1 — Multi-PSM OCR Sweep
Run Tesseract with 4 different PSM modes and union the results:
```python
PSM_MODES = [3, 4, 6, 11]
# PSM 3: fully automatic (default)
# PSM 4: single column of text blocks
# PSM 6: single uniform block
# PSM 11: sparse text — finds as much text as possible
```
Union all extracted text. This handles rotated content, mixed layouts, and partial renders.

### Stage 2 — Image Preprocessing Variants
Run Stage 1 on 3 image variants:
1. **Grayscale** (baseline)
2. **Inverted** — for dark-background receipts (Banesco PM, BDV banner)
3. **Adaptive threshold** — `cv2.adaptiveThreshold(ADAPTIVE_THRESH_GAUSSIAN_C, THRESH_BINARY, 11, 2)`

Each variant may reveal text invisible to others.

### Stage 3 — Region Crop Sweep
Divide image into horizontal strips (top 25%, middle 50%, bottom 25%) and run OCR independently on each strip with PSM 6. Recombine. This prevents layout elements in one region from confusing PSM for another region.

### Stage 4 — Pattern Hunting
On the unioned text from all above stages, apply broad pattern hunters:

```python
HUNTERS = {
    "order_number":  r'\b(\d{18,21})\b',
    "usdt_amount":   r'(\d+[\.,]\d{2})\s*USDT',
    "fiat_bs":       r'Bs[\.\s]*([0-9][0-9\.,]+)',
    "reference":     r'(?:referencia|Referencia|REFERENCIA)[:\s]*\n?\s*(\d{6,15})',
    "date_dmy":      r'\b(\d{2}/\d{2}/\d{2,4})\b',
    "date_ymd":      r'\b(\d{4}-\d{2}-\d{2})\b',
    "time_hms":      r'\b(\d{2}:\d{2}(?::\d{2})?)\b',
    "cedula":        r'\b([VEJvej]-?\d{6,9})\b',
    "phone":         r'\b(04\d{2}[-\s]?\d{3}[-\s]?\d{4})\b',
    "price_ves":     r'(?:Precio|precio)[:\s]*Bs[\s\.]*([0-9][0-9\.,]+)',
    "order_type_buy": r'\b(Comprar|comprar|Buy|BUY)\b',
    "order_type_sell": r'\b(Vender|vender|Sell|SELL)\b',
}
```

### Stage 5 — Bank Hint Detection
Even in God mode, try to detect bank so output can set the `bank` field:
```python
BANK_HINTS = {
    "bancamiga":  ["bancamiga", "BANCAMIGA"],
    "banesco":    ["banesco", "BANESCO", "operacion exitosa"],
    "mercantil":  ["tpago", "transferencia fue exitosa"],
    "bnc":        ["bnc", "BNC", "banco nacional de credito"],
    "bdv":        ["banco de venezuela", "BDV"],
}
```

---

## 4. Confidence Scoring

Assign a confidence score (0.0–1.0) to each extracted field:

| Condition | Confidence |
|-----------|-----------|
| Field found in ≥2 OCR variants | 0.9 |
| Field found in only 1 variant | 0.6 |
| Field found via broad hunter only (no label) | 0.4 |
| Field is ambiguous (multiple candidates) | 0.3 |

Fields with confidence < 0.4 → set to `null` and log warning.

---

## 5. Ambiguity Resolution

When multiple candidates are found for the same field:

- **order_number**: Take the longest (18-21 digits). If tie, take first occurrence in text.
- **fiat_bs**: If multiple Bs. amounts found, take the largest (likely the total, not commission).
- **date**: Prefer DD/MM/YYYY format over YY variant. Prefer date closest to WhatsApp message timestamp.
- **reference**: Prefer 8-12 digit numbers. Avoid numbers that look like phone numbers (starting with 04).

---

## 6. Output Schema

Same as pattern modules, with added metadata:

```json
{
  "image_type": "unknown",
  "extractor": "god",
  "bank": "unknown | bancamiga | banesco | mercantil | bnc | bdv",
  "extraction_confidence": 0.65,
  "fields_found": ["fiat_amount", "reference", "date"],
  "fields_null": ["order_number", "cedula_beneficiary"],
  "warnings": ["multiple_fiat_amounts_found", "date_ambiguous"],

  "order_type": null,
  "usdt_amount": null,
  "fiat_amount": 18300.00,
  "unit_price": null,
  "commission_usdt": null,
  "order_number": null,
  "created_at": null,
  "reference": "085619932",
  "reference_confidence": "low",
  "date": "2026-04-17",
  "time": "02:58:00",
  "datetime_iso": "2026-04-17T02:58:00",
  "cedula_beneficiary": null,
  "phone_dest": null,
  "concept": null,
  "is_pago_movil": false
}
```

---

## 7. Logging

Every God Extractor invocation must log:
```
[GOD_EXTRACTOR] image=<filename> bank=<detected|unknown> 
  confidence=<score> fields_found=<list> psm_variants=4 
  image_variants=3 duration_ms=<N>
```

This telemetry helps identify which image types should eventually get a dedicated pattern module.

---

## 8. Performance Budget

God Extractor is inherently slower than pattern modules (12 OCR passes vs 1). Acceptable budget:
- Target: < 8 seconds per image
- If > 8 seconds: skip Stage 3 (region crop) and log `"god_extractor_fast_mode": true`

---

## 9. Integration

```
Location: src/python/extractors/god_extractor.py
Called from: src/python/extractors/router.py
Trigger:
  1. classifier returns "unknown"  
  2. Specific extractor returns dict where all primary fields are null
     (primary = order_number, fiat_amount, reference)
```

Router pseudocode:
```python
result = route_to_specific_extractor(image_type, text, image)
if result is None or all_primary_null(result):
    result = god_extractor.extract(image_path)
    result["extractor"] = "god"
return result
```

---

## 10. What God Extractor Does NOT Do

- Does NOT call any LLM or external API (zero AI at runtime rule)
- Does NOT invent new output fields
- Does NOT modify images on disk
- Does NOT attempt to parse multi-transaction list views (log warning and return empty)
- Does NOT try to extract data outside the known field set

---

## 11. Agent Instructions

```
TASK: Create src/python/extractors/god_extractor.py
- Implement extract(image_path: str) -> dict
- Implement the 5-stage pipeline described in this PRD
- Use only: pytesseract, cv2, re, PIL — no new dependencies
- Output schema must match existing bank_receipt output schema exactly
- Add god extractor call to router.py as fallback (last resort only)
- Test on an image that no specific extractor handles
- Log all invocations with the telemetry format above
- Do NOT modify any existing extractor file
- Do NOT modify accountingBot.js or any cycle/stats logic
```
