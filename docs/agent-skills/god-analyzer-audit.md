# Skill: God Analyzer Data Audit
**Trigger**: When the user asks to audit, verify, or check the extracted data (orders, cycles, volume) from a video, screenshot, or expedition file.

## Context
The bot extracts P2P trading data from Binance screenshots and videos using OCR. Due to the nature of scrolling videos and screenshot overlaps, the raw extracted data contains massive duplication, sometimes missing timestamps, and occasional OCR artifacts. 

## Audit Workflow

When asked to audit extracted data (like `tmp/video_test_output.json` or any `data/expedientes/*.json`), follow these steps exactly:

### 1. Count Total vs Unique Orders
- **Total Reads**: Count the raw number of order objects extracted.
- **Unique Orders**: Group by `order_number` (using prefix matching of at least 15 chars, as OCR often misreads the last 2-4 digits).
- **Fallback**: If `order_number` is null, group by `order_type` + `usdt_amount` + `unit_price` (±1%).

### 2. Breakdown by Type (Buy / Sell / Expense)
- **Comprar (Buys)**: Tally total unique buy orders and sum the `usdt_amount` and `fiat_amount`.
- **Vender (Sells)**: Tally total unique sell orders and sum the `usdt_amount`.
- **Expenses**: Check if any Sell order is `< 50 USDT`. These are operational expenses, NOT trading cycles. Keep them isolated.

### 3. Check Data Quality & Interpolation
- Verify the chronological sequence. Do orders have `date` or `timestamp`?
- Highlight how many orders lacked timestamps but were sandwiched between known dates (Phase 3.5 interpolation).
- Identify orders where `god_extractor` stepped in (usually marked as `type: "unknown"` with a high confidence score but missing standard fields).

### 4. Cycle Profitability Snapshot (If applicable)
- Verify that Sells are chronological.
- Ensure Buys are correctly bracketed within the temporal windows `[sell[i].timestamp, sell[i+1].timestamp)`.
- If requested, compute the estimated profit taking into account the 0.25% commission base (+0.30% for Pago Movil buys).

## Output Format
Always present the audit findings in a clear, concise summary:
1. **Volumen General**: [X] órdenes únicas encontradas (de [Y] lecturas en bruto).
2. **Distribución**: [X] Compras ([Y] USDT) | [Z] Ventas ([W] USDT).
3. **Calidad del OCR**: Qué tan limpias salieron las fechas y si hubo que interpolar.
4. **Alerta de Duplicados**: Confirmar que el deduplicador (JS) está filtrando correctamente las redundancias del scroll del video.
