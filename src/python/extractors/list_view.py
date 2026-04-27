"""
Extract multiple orders from a Binance P2P list/history view screenshot.
Splits text into order blocks using '(Comprar|Vender) USDT' as delimiter.
"""

import re
import sys
import os

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

from utils import parse_spanish_number, detect_bank


def extract_list_view(text, image_path):
    # Remove the pinned tab headers to prevent false positive "Cancelado" on the first order
    text = re.sub(r"todo\s+completadas?\s*cancelad[oa]s?", "", text, flags=re.IGNORECASE)
    
    orders = []

    # Split into blocks using lookahead to keep the delimiter
    blocks = re.split(r"(?=(?:Comprar|Vender)\s+)", text, flags=re.IGNORECASE)

    for block in blocks:
        block_stripped = block.strip()
        if not block_stripped:
            continue

        block_lower = block_stripped.lower()

        if not re.search(r"(?:comprar|vender)\s+", block_lower) and not re.search(r"monto|precio|cantidad", block_lower):
            continue

        order = {
            "order_type": None,
            "fiat_amount": None,
            "unit_price": None,
            "usdt_amount": None,
            "order_number": None,
            "date": None,
            "counterpart": None,
            "payment_method": None,
            "status": None,
        }

        # Order type - MUST check first because status default depends on it
        if re.search(r"comprar\s+", block_lower):
            order["order_type"] = "Comprar"
        elif re.search(r"vender\s+", block_lower):
            order["order_type"] = "Vender"

        # Status (Completado/Cancelado) 
        # Tesseract handles columns weirdly, so we search anywhere in the block
        # IMPORTANT: If order_type exists but no status found, default to "Completado"
        # because Binance shows "Completado" by default - only cancelled shows "Cancelado"
        # 
        # NOTE: "Cancelado" in Binance UI is often in DARK GRAY text while "Completado" is in white.
        # This causes OCR to misread "Cancelado" as "caneelado", "cancelada", etc.
        # We use flexible matching to catch these OCR errors from dark gray text.
        if re.search(r"can[cé]?[ée]?l?elad[oa]?|cancel[ad]?[oa]?|cancelelad[oa]?", block_lower, re.IGNORECASE):
            order["status"] = "Cancelado"
        elif re.search(r"completad[oa]", block_lower):
            order["status"] = "Completado"
        elif order["order_type"]:  # If we have order type but no explicit status
            order["status"] = "Completado"  # Default to Completado (Binance default)

        # Fiat amount: "Monto Bs X"
        fiat_match = re.search(r"monto[^\d]*([\d\.,]+)", block_lower)
        if fiat_match:
            val = parse_spanish_number(fiat_match.group(1))
            if val and val > 50:
                order["fiat_amount"] = val

        # Unit price: "Precio Bs X"
        price_match = re.search(r"precio[^\d]*([\d\.,]+)", block_lower)
        if price_match:
            val = parse_spanish_number(price_match.group(1))
            if val and val > 50:
                order["unit_price"] = val

        # Disjointed Layout Fallback
        if not order["fiat_amount"] or not order["unit_price"]:
            bs_matches = re.findall(r"bs\s*([\d\.,]+)", block_lower)
            if len(bs_matches) >= 2:
                val1 = parse_spanish_number(bs_matches[0])
                val2 = parse_spanish_number(bs_matches[1])
                if val1 and val2:
                    order["fiat_amount"] = val1
                    order["unit_price"] = val2

        # USDT amount
        usdt_match = re.search(
            r"cantidad\s+(?:recibida|total)\s+([\d\.,]+)", block_lower
        )
        if not usdt_match:
            usdt_match = re.search(r"([\d\.,]+)\s*(?:usd|usot|us0t|us)", block_lower)
        if not usdt_match:
            lines = block_lower.split('\n')
            for idx, line in enumerate(lines):
                if 'orden' in line and idx > 0:
                    fallback_match = re.search(r"([\d\.,]+)", lines[idx-1])
                    if fallback_match:
                        usdt_match = fallback_match
                        break

        if usdt_match:
            val = parse_spanish_number(usdt_match.group(1))
            if val and val < 100000:
                order["usdt_amount"] = val

        # Order number: "Orden XXXXXXXXX" (17-20 digits)
        order_match = re.search(r"orden\s+(\d{17,20})", block_lower)
        if order_match:
            order["order_number"] = order_match.group(1)

        # Date and counterpart
        date_match = re.search(r"(\d{2}-\d{2})\s+(\d{2}:\d{2}:\d{2})", block_stripped)
        if date_match:
            order["date"] = f"{date_match.group(1)} {date_match.group(2)}"

            for line in block_stripped.split("\n"):
                if date_match.group(1) in line and date_match.group(2) in line:
                    cp_match = re.match(
                        r"(.+?)\s*\d{2}-\d{2}\s+\d{2}:\d{2}:\d{2}", line
                    )
                    if cp_match:
                        cp = cp_match.group(1).strip()
                        cp = re.sub(r'["""\u201c\u201d]+$', "", cp).strip()
                        if cp:
                            order["counterpart"] = cp
                    break

        # Payment method
        order["payment_method"] = detect_bank(block_stripped)

        orders.append(order)

    return orders
