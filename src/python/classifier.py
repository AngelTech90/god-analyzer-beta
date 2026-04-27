"""
Image type classification — determines which extractor to use.

Priority order:
  1. Binance detail view ("detalles de la orden") — HIGHEST, checked first
  2. Binance list view ("historial" or >=2 order blocks)
  3. Bank receipt (bank-specific keywords, no Binance context)
  4. Default → detail view
"""

import re


def detect_image_type(text):
    """
    Classify OCR text as list view, detail view, or bank receipt.
    Returns "list", "detail", or "bank_receipt".
    """
    lower = text.lower()

    # --- Binance checks FIRST (before bank keywords) ---
    # Binance detail view: "detalles de la orden" is unambiguous
    if "detalles de la orden" in lower:
        return "detail"

    # Binance list view: "historial" header
    if "historial" in lower:
        return "list"

    # Multiple order blocks → list view
    order_blocks = re.findall(r"(?:comprar|vender)\s+usdt", lower)
    if len(order_blocks) >= 2:
        return "list"

    # Single "Comprar USDT" or "Vender USDT" + USDT amounts → Binance detail
    # This catches detail views that lack "detalles de la orden" header
    binance_keywords = ["usdt", "binance", "p2p", "completado", "orden completada"]
    has_binance = any(kw in lower for kw in binance_keywords)

    if has_binance and re.search(r"(?:comprar|vender)\s+usdt", lower):
        return "detail"

    # --- Bank receipt keywords (checked AFTER Binance) ---
    bank_keywords = [
        "banesco", "0134", "nro. celular de origen", "numero celular de origen",
        "tpago fue exitoso", "cuenta origen:", "tpago",
        "provincial", "0108", "dinero rápido", "bbva",
        "consultar recibos", "exportar movimientos", "transferencia exitosa",
        "tu transferencia fue exitosa",
        "recibo de transferencia", "nro. de referencia", "numero de referencia",
        "comprobante de operación", "comprobante de operacion",
        "bancamiga", "cuenta debitada", "cuenta abonada",
    ]

    for kw in bank_keywords:
        if kw in lower:
            return "bank_receipt"

    # Pago movil / referencia as bank receipt — but ONLY if no Binance context
    if not has_binance:
        pm_keywords = ["pago movil", "pago móvil", "referencia:"]
        for kw in pm_keywords:
            if kw in lower:
                return "bank_receipt"

    # Negative logic: no crypto keywords + has money amounts → bank receipt
    if not has_binance:
        if re.search(r'\d+[,\.]\d{2}\b', lower):
            return "bank_receipt"

    return "detail"
