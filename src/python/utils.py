"""
Shared parsing utilities for OCR extraction.
"""

import re


KNOWN_BANKS = [
    (r"banesco", "Banesco"),
    (r"mercantil", "Mercantil"),
    (r"tpago", "Mercantil"),
    (r"tu transferencia fue exitosa", "Mercantil"),
    (r"provincial", "Provincial"),
    (r"bancamiga", "Bancamiga"),
    (r"\bbnc\b", "BNC"),
    (r"pago\s*m[oó]vil", "Pago Movil"),
    (r"bicentenario", "Bicentenario"),
    (r"comprobante de operaci[oó]n", "BDV"),
    (r"\b0102\b", "BDV"),
]


def parse_spanish_number(text):
    """
    Parse a number string that may use Spanish/European formatting.
    - Comma as decimal separator: "36,54" → 36.54
    - Dot as thousands + comma as decimal: "22.833,2" → 22833.2
    - Dot as decimal (standard): "623.31" → 623.31
    - Comma as thousands separator: "22,833" → 22833
    - Mixed with comma as thousands: "1,000.74" → 1000.74
    Returns float or None on failure.
    """
    s = text.strip()
    if not s:
        return None

    has_dot = "." in s
    has_comma = "," in s

    if has_dot and has_comma:
        if s.rindex(",") > s.rindex("."):
            s = s.replace(".", "").replace(",", ".")
        else:
            s = s.replace(",", "")
    elif has_comma and not has_dot:
        parts = s.split(",")
        if len(parts) == 2 and len(parts[1]) <= 2:
            s = s.replace(",", ".")
        else:
            s = s.replace(",", "")

    try:
        return float(s)
    except ValueError:
        return None


def detect_bank(text):
    """
    Detect bank/payment method from OCR text.
    Returns canonical bank name or None.
    """
    lower = text.lower()
    for pattern, canonical in KNOWN_BANKS:
        if re.search(pattern, lower):
            return canonical
    return None


def detect_pago_movil(text):
    """Check if OCR text indicates a Pago Movil transaction."""
    return any(kw in text.lower() for kw in [
        "pago movil", "pago móvil", "tpago", "dinero rápido",
        "celular de origen", "telefono", "teléfono", "pagomovil"
    ])
