"""
Extract a single order from a Binance P2P detail view screenshot.
Supports two variants:
  - ideal: expanded panel with order_number, timestamp, commission, counterparty
  - not_ideal: collapsed panel with only basic fields (no order_number, no timestamp)
Uses header sign detection for order type and parses labeled fields.
"""

import re
import cv2
import pytesseract
import sys
import os

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

from utils import parse_spanish_number, detect_bank


def _detect_order_type_from_header(image_path):
    """
    Detect order type from the header of Binance P2P 'Detalles de la Orden' screenshots.
    The header shows signed USDT amounts:
      -1,000.74 USDT  →  Vender (giving away USDT)
      +21.89 USDT     →  Comprar (receiving USDT)
    Falls back to keyword matching if no sign is found.
    Returns "Comprar", "Vender", or None.
    """
    img = cv2.imread(image_path)
    if img is None:
        return None

    h, w = img.shape[:2]
    header = img[0 : int(h * 0.25), :]
    gray = cv2.cvtColor(header, cv2.COLOR_BGR2GRAY)

    _, thresh = cv2.threshold(gray, 200, 255, cv2.THRESH_BINARY)
    text_bin = pytesseract.image_to_string(thresh, lang="spa", config="--psm 6")

    inv = cv2.bitwise_not(thresh)
    text_inv = pytesseract.image_to_string(inv, lang="spa", config="--psm 6")

    combined = (text_bin + " " + text_inv).lower()

    sign_match = re.search(r"([+-])\s*[\d\.,]+\s*usd[t1i7]", combined)
    if sign_match:
        return "Vender" if sign_match.group(1) == "-" else "Comprar"

    if any(kw in combined for kw in ["comprar", "compraste", "compra completada"]):
        return "Comprar"
    if any(kw in combined for kw in ["vender", "vendiste", "venta completada"]):
        return "Vender"

    return None


def _is_ideal(text):
    """
    Check if the detail view has an expanded panel (ideal variant).
    Ideal views show N.º de orden, Hora de creación, and counterparty alias.
    OCR renders º as 9, ?, °, etc. — we match broadly.
    The trailing \\d ensures we don't match 'Detalles de la Orden' by accident.
    """
    return bool(re.search(r'N\S+\s+de\s+orden\s+\d', text, re.IGNORECASE))


def _extract_common(text, image_path):
    """
    Extract fields common to both ideal and not-ideal detail views:
    order_type, usdt_amount, fiat_amount, unit_price, payment_method.
    """
    order = {
        "order_type": None,
        "fiat_amount": None,
        "unit_price": None,
        "usdt_amount": None,
        "order_number": None,
        "date": None,
        "created_at": None,
        "counterpart": None,
        "counterparty": None,
        "payment_method": None,
        "detail_variant": None,
        "commission_usdt": None,
        "total_usdt": None,
        "released_usdt": None,
        "status": None,
    }

    text_lower = text.lower()

    # --- Order type: primary = header sign detection, fallback = keywords ---
    header_type = _detect_order_type_from_header(image_path)
    if header_type:
        order["order_type"] = header_type
    else:
        if any(kw in text_lower for kw in ["comprar", "compraste", "compra completada"]):
            order["order_type"] = "Comprar"
        elif any(kw in text_lower for kw in ["vender", "vendiste", "venta completada"]):
            order["order_type"] = "Vender"
        elif "compra" in text_lower and "venta" not in text_lower:
            order["order_type"] = "Comprar"
        elif "venta" in text_lower and "compra" not in text_lower:
            order["order_type"] = "Vender"

    # --- Unit price ---
    price_match = re.search(r"precio\s+bs\s+([\d\.,]+)", text_lower)
    if not price_match:
        price_match = re.search(r"(?:precio|tasa)[^\d]*([\d\.,]+)", text_lower)
    if price_match:
        val = parse_spanish_number(price_match.group(1))
        if val is not None:
            order["unit_price"] = val

    # --- USDT amount ---
    usdt_match = re.search(
        r"cantidad\s+(?:total|a\s+recibir)\s+([\d\.,]+)\s*usd[t1i7]", text_lower
    )
    if not usdt_match:
        usdt_all = re.findall(r"([+-]?[\d\.,]+)\s*usd[t1i7]", text_lower)
        if usdt_all:
            candidates = []
            for raw in usdt_all:
                val = parse_spanish_number(raw)
                if val is not None and val > 0:
                    candidates.append(val)
            if candidates:
                order["usdt_amount"] = max(candidates)
    if usdt_match and order["usdt_amount"] is None:
        order["usdt_amount"] = parse_spanish_number(usdt_match.group(1))

    # --- Fiat amount ---
    fiat_match = re.search(r"cantidad\s*(?:en\s*)?fiat\s*bs\s*([\d\.,]+)", text_lower)
    if not fiat_match:
        fiat_match = re.search(r"cantidad\s*(?:en\s*)?fiat[^\d]*([\d\.,]+)", text_lower)
    if not fiat_match:
        fiat_match = re.search(
            r"(?:cantidad|monto)[^\d]*([\d\.,]+)\s*(?:ves|bs)?", text_lower
        )
    if not fiat_match:
        fiat_match = re.search(r"([\d\.,]+)\s*(?:ves|bs)", text_lower)
    if fiat_match:
        val = parse_spanish_number(fiat_match.group(1))
        if val is not None:
            order["fiat_amount"] = val

    # --- Fallback Bs classification ---
    bs_raw = re.findall(r"bs[\s/]*([\d\.,]+)", text_lower)
    bs_numbers = []
    for raw in bs_raw:
        val = parse_spanish_number(raw)
        if val is not None:
            bs_numbers.append(val)

    if bs_numbers:
        for num in sorted(bs_numbers):
            if order["unit_price"] is None and 20 <= num <= 2000:
                order["unit_price"] = num
            elif order["fiat_amount"] is None and num > 2000:
                order["fiat_amount"] = num

    # --- Cross-validation ---
    if order["unit_price"] is None and order["usdt_amount"] and order["fiat_amount"]:
        derived = order["fiat_amount"] / order["usdt_amount"]
        if 20 <= derived <= 2000:
            order["unit_price"] = round(derived, 2)

    # --- Payment method ---
    metodo_match = re.search(r"m[eé]todo\s+de\s+pago\s+(.+)", text_lower)
    if metodo_match:
        order["payment_method"] = detect_bank(metodo_match.group(1))
    if order["payment_method"] is None:
        order["payment_method"] = detect_bank(text)

    # --- Status ---
    if re.search(r"orden\s+completada", text_lower):
        order["status"] = "completed"

    return order


def _extract_ideal(text, image_path):
    """
    Extract all fields from an ideal (expanded panel) detail view.
    Ideal views include: order_number, timestamp, commission, counterparty.
    """
    order = _extract_common(text, image_path)
    order["detail_variant"] = "ideal"

    # --- Order number ---
    # OCR variants: "N.9 de orden 228770...", "N.? de orden 228780..."
    order_match = re.search(r'N\S+\s+de\s+orden\s+(\d{15,25})', text, re.IGNORECASE)
    if order_match:
        order["order_number"] = order_match.group(1)
    else:
        # Broader fallback: any 17-21 digit number
        fallback = re.search(r'\b(\d{17,21})\b', text)
        if fallback:
            order["order_number"] = fallback.group(1)

    # --- Timestamp ---
    # "Hora de creación 2026-04-13 10:16:41"
    ts_match = re.search(
        r'Hora\s+de\s+creaci[oó]n\s+(\d{4}-\d{2}-\d{2}\s+\d{2}:\d{2}:\d{2})', text
    )
    if ts_match:
        raw = ts_match.group(1)
        order["date"] = raw
        order["created_at"] = raw.replace(" ", "T")

    # --- Commission ---
    # "Comisión -0.05 USDT" or "Comisión 0.06 USDT"
    comm_match = re.search(
        r'Comisi[oó]n\s+[-]?(\d+[\.,]\d+)\s*USDT', text, re.IGNORECASE
    )
    if comm_match:
        order["commission_usdt"] = parse_spanish_number(comm_match.group(1))

    # --- Total USDT (buys: gross before commission) ---
    # Buy: "Cantidad total 23.21 USDT" = total_usdt (gross, before commission)
    # Sell: "Cantidad total 6.52 USDT" = usdt_amount (the sell amount itself)
    total_match = re.search(
        r'Cantidad\s+total\s+(\d+[\.,]\d+)\s*USDT', text, re.IGNORECASE
    )
    if total_match:
        val = parse_spanish_number(total_match.group(1))
        if order["order_type"] == "Comprar":
            order["total_usdt"] = val

    # --- Released USDT (sells: net after commission) ---
    # "Cantidad liberada 6.46 USDT"
    released_match = re.search(
        r'Cantidad\s+liberada\s+(\d+[\.,]\d+)\s*USDT', text, re.IGNORECASE
    )
    if released_match:
        order["released_usdt"] = parse_spanish_number(released_match.group(1))

    # --- Counterparty ---
    # Buy: "Apodo del vendedor <name>"
    # Sell: "Alias del comprador <name>"
    cp_match = re.search(
        r'(?:Apodo\s+del\s+vendedor|Alias\s+del\s+comprador)\s+(.+?)(?:\n|$)', text
    )
    if cp_match:
        cp = cp_match.group(1).strip()
        order["counterpart"] = cp
        order["counterparty"] = cp

    return order


def _extract_not_ideal(text, image_path):
    """
    Extract basic fields from a not-ideal (collapsed panel) detail view.
    Sets order_number, created_at, counterparty to None explicitly.
    Dedup for these orders relies on amount+price matching in JS layer.
    """
    order = _extract_common(text, image_path)
    order["detail_variant"] = "not_ideal"
    order["order_number"] = None
    order["created_at"] = None
    order["counterpart"] = None
    order["counterparty"] = None
    order["commission_usdt"] = None
    order["total_usdt"] = None
    order["released_usdt"] = None

    return order


def extract_detail_view(text, image_path):
    """
    Main entry point for detail view extraction.
    Routes to ideal or not-ideal sub-extractor based on expanded panel detection.
    Returns list with single order dict (same contract as before).
    """
    if _is_ideal(text):
        order = _extract_ideal(text, image_path)
    else:
        order = _extract_not_ideal(text, image_path)

    return [order]
