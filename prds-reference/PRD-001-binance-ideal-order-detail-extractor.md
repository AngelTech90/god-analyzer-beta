# PRD-001 — Binance Ideal Order Detail View Extractor
**Pattern Module | OCR Engine Expansion | God Analyzer Beta**

---

## 1. Purpose

Provide a fast, position-aware extractor for Binance P2P **individual order detail screenshots** when the detail panel is **fully expanded** ("ideal" state). This is the highest-confidence OCR path — all critical fields are visible at known pixel positions — and must be implemented as a dedicated pattern module, never merged into the generic fallback.

**Scope boundary:** This module handles only `detail_view` images classified by `classifier.py`. The existing `detail_view.py` module may already extract these; this PRD specifies the *ideal* (fully-expanded) sub-pattern that enables skip-logic for missing fields and faster regex paths.

---

## 2. Background & Image Evidence

Two screenshot variants exist for the same order:

| Variant | File | Expanded panel? |
|---------|------|-----------------|
| **Ideal** | `binance_buy_individual_order_ideal.jpeg` | ✅ Yes — shows Comisión, N.º de orden, Hora de creación, Apodo |
| **Not-ideal** | `binance_buy_individual_order_not-ideal.jpeg` | ❌ No — panel collapsed, only 3 summary fields visible |

Same pair exists for sell orders (`binance_sell_individual_order_ideal.jpeg` / `_not-ideal.jpeg`).

### Ideal BUY order — field map (top → bottom, left → right)
```
[Header: "Detalles de la Orden"]
[Amount: "+23.16 USDT"  ← large font, green]
[Status: "✓ Orden completada"]
[Subtitle: "Se depositaron 23.16 USDT en tu cuenta de Fondos"]

[Card panel — EXPANDED:]
  Comprar USDT                        [Chat button]
  Cantidad en fiat        Bs 14,304.46
  Precio                  Bs 616.136
  Cantidad a recibir      23.16 USDT
    └─ Cantidad total     23.21 USDT
    └─ Comisión           -0.05 USDT

  N.º de orden            228770113377774432256  [copy icon]
  Hora de creación        2026-04-13 10:16:41
  Apodo del vendedor      忍耐⼒

[Método de pago]          Pago Movil
[Necesito ayuda]
[Dejar comentario]
[Seguir a este usuario]
```

### Ideal SELL order — field map
```
[Header: "Detalles de la Orden"]
[Amount: "-6.52 USDT"  ← large font, red]
[Status: "✓ Orden completada"]
[Subtitle: "Vendido exitosamente 6.52 USDT"]

[Card panel — EXPANDED:]
  Vender USDT                         [Chat button]
  Cantidad en fiat        Bs 4,000
  Precio                  Bs 618.61
  Cantidad total          6.52 USDT
    └─ Cantidad liberada  6.46 USDT
    └─ Comisión           0.06 USDT

  N.º de orden            22878055331506360320  [copy icon]
  Hora de creación        2026-04-16 07:25:08
  Alias del comprador     Camaguanusdt

[Método de pago]          Mercantil
[Mi comentario]           👍 Positiva
[Repetir comercio]        [yellow button]
```

---

## 3. Field Extraction Specification

### 3.1 Order Type Detection
- Detect from header card text: `Comprar` → `buy`, `Vender` → `sell`
- Fallback: sign of amount in header (`+` → buy, `-` → sell)
- Regex: `r'(Comprar|Vender)\s+USDT'`

### 3.2 USDT Amount (header)
- Source: Large amount line at top of screen
- Regex: `r'[+\-]?\s*(\d+[\.,]\d+)\s*USDT'`
- Strip sign; sign determines order type when header not readable
- This is `usdt_amount` (net received/sent)

### 3.3 Fiat Amount
- Label: `Cantidad en fiat`
- Regex: `r'Cantidad\s+en\s+fiat\s+Bs[\s\.]*([0-9][0-9\.,]+)'`
- Parse with `parse_spanish_number()` (handles `.` thousand sep, `,` decimal)

### 3.4 Unit Price
- Label: `Precio`
- Regex: `r'Precio\s+Bs[\s\.]*([0-9][0-9\.,]+)'`
- Note: Binance uses `Bs 616.136` (dot = decimal, not thousand sep for prices)

### 3.5 Commission
- BUY label: `Comisión` (with accent ó)
- SELL label: `Comisión` (same)
- Regex: `r'Comisi[oó]n\s+[\-]?(\d+[\.,]\d+)\s*USDT'`
- Store as positive float regardless of sign in receipt

### 3.6 Order Number
- Label: `N.º de orden` or `N.° de orden`
- Regex: `r'N[\.\º\°]+\s*de\s+orden\s+(\d{15,25})'`
- This is the primary dedup key — must extract reliably

### 3.7 Creation Timestamp
- Label: `Hora de creación`
- Format: `2026-04-13 10:16:41`
- Regex: `r'Hora\s+de\s+creaci[oó]n\s+(\d{4}-\d{2}-\d{2}\s+\d{2}:\d{2}:\d{2})'`
- Convert to ISO 8601 for storage

### 3.8 Counterparty Alias
- BUY label: `Apodo del vendedor`
- SELL label: `Alias del comprador`
- Regex: `r'(?:Apodo\s+del\s+vendedor|Alias\s+del\s+comprador)\s+(.+?)(?:\n|$)'`
- May contain Unicode (Chinese chars, etc.) — preserve as-is

### 3.9 Payment Method
- Label: `Método de pago`
- Regex: `r'M[eé]todo\s+de\s+pago\s+(.+?)(?:\n|$)'`
- Known values: `Pago Movil`, `Mercantil`, `Banesco`, `BNC`, `Bancamiga`
- Normalize: if contains `Pago` and `Movil` → `pago_movil: true`

### 3.10 Expanded Panel Detection (ideal vs not-ideal routing)
- Check if `N.º de orden` line is present in OCR text
- If found → ideal path (all fields available)
- If not found → not-ideal path (only summary fields, no order_number from this image)

---

## 4. Output Schema

```json
{
  "image_type": "detail_view",
  "detail_variant": "ideal",
  "order_type": "buy | sell",
  "usdt_amount": 23.16,
  "fiat_amount": 14304.46,
  "unit_price": 616.136,
  "commission_usdt": 0.05,
  "total_usdt": 23.21,
  "released_usdt": null,
  "order_number": "22877011337774432256",
  "created_at": "2026-04-13T10:16:41",
  "counterparty": "忍耐⼒",
  "payment_method": "Pago Movil",
  "is_pago_movil": true,
  "status": "completed"
}
```

---

## 5. Not-Ideal Variant Handling

When `detail_variant = "not-ideal"` (collapsed panel):
- Extract: `order_type`, `usdt_amount`, `fiat_amount`, `unit_price`, `payment_method`
- Set `order_number = null`, `created_at = null`, `counterparty = null`
- Set `detail_variant = "not_ideal"` so JS layer knows dedup must rely on amount+price matching
- Do NOT attempt prefix-match dedup for these — wait for list-view or ideal screenshot to supply `order_number`

---

## 6. Pre-Processing Requirements

- **Language**: `pytesseract` with `lang='spa'`
- **PSM**: `--psm 4` (assume single column of text blocks) for full image
- **Pre-crop for order number region**: crop `y: 55-75%` of image height to improve OCR on the order number line (avoids emoji/Unicode interference from counterparty alias)
- **Contrast boost**: apply `cv2.convertScaleAbs(alpha=1.3, beta=10)` before OCR — dark background variant (sell orders) benefits significantly

---

## 7. Integration Points

| Concern | Location |
|---------|----------|
| Image type routing | `src/python/classifier.py` → returns `"detail_view"` |
| Module entry point | `src/python/extractors/detail_view.py` → add `_is_ideal()` check |
| No new files needed | Extend existing `detail_view.py` with `_extract_ideal()` and `_extract_not_ideal()` sub-functions |
| Output consumed by | `src/orchestrators/accountingBot.js` → `processOcrResults()` |

---

## 8. Testing

Use these reference images from `data/testing_ocr_images/`:
- `binance_buy_individual_order_ideal.jpeg` → expect `order_number="22877011337774432256"`, `usdt_amount=23.16`, `order_type="buy"`, `is_pago_movil=true`
- `binance_sell_individual_order_ideal.jpeg` → expect `order_number="22878055331506360320"`, `usdt_amount=6.52`, `order_type="sell"`, `payment_method="Mercantil"`
- `binance_buy_individual_order_not-ideal.jpeg` → expect `detail_variant="not_ideal"`, `order_number=null`
- `binance_sell_individual_order_not-ideal.jpeg` → expect `detail_variant="not_ideal"`, `order_number=null`

**Regression guard**: Run existing list-view tests after any change to `detail_view.py`. List-view extractor (`list_view.py`) must not be touched.

---

## 9. Agent Instructions

```
TASK: Extend src/python/extractors/detail_view.py
- Add _is_ideal(text: str) -> bool  — checks for "N.º de orden" presence
- Add _extract_ideal(text: str, raw_image) -> dict
- Add _extract_not_ideal(text: str, raw_image) -> dict
- Route from existing extract_detail_view() entry point
- Do NOT modify list_view.py, router.py, or __init__.py
- Run all 4 reference images through the new code and print extracted dicts
- Confirm order_number extracted for both ideal images
- Confirm detail_variant="not_ideal" and order_number=null for collapsed images
DO NOT TOUCH: runCycleApproximation(), computeOperatingStats(), isSameRealOrder()
```
