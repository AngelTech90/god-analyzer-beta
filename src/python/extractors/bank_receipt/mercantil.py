"""
Mercantil bank receipt extractor.

Two formats:
1. Transfer: "Tu transferencia fue exitosa" — label: value on next line
2. Pago Movil (Tpago): "Tu Tpago fue exitoso" — label: value on next line

Common layout:
  Monto (Bs.):           → amount (next line)
  Nro. de referencia:    → reference (next line)
  Fecha y hora de envío: → date + time (next line, "07/04/2026 a las 8:15:52 AM")
  Cuenta origen:         → source account (next line)
  Cuenta destino:        → dest account/cedula (next line)
  Concepto:              → concept (next line)

NOTE: Word "mercantil" NEVER appears in OCR. Detection via "tpago" or
      "tu transferencia fue exitosa".
"""

import re
import sys
import os

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__)))))

from utils import parse_spanish_number
from extractors.bank_receipt.base import (
    make_receipt_skeleton,
    parse_receipt_date,
    parse_receipt_time,
    parse_cedula,
    parse_amount_bs,
    finalize_receipt,
)


def extract_mercantil(text, lines, image_path):
    """Extract data from a Mercantil bank receipt."""
    receipt = make_receipt_skeleton()
    receipt["bank"] = "Mercantil"

    # Detect pago movil (tpago)
    text_lower = text.lower()
    receipt["is_pago_movil"] = "tpago" in text_lower

    # Date — try Mercantil-specific format first: "07/04/2026 a las 8:15:52 AM"
    merc_date = re.search(
        r'[Ff]echa\s+y\s+hora\s+de\s+env[íi]o:\s*\n?\s*(\d{2}/\d{2}/\d{4})\s+a\s+las\s+(\d{1,2}:\d{2}(?::\d{2})?)\s*([APap][Mm])?',
        text
    )
    if merc_date:
        receipt["date"] = merc_date.group(1)
        time_str = merc_date.group(2)
        ampm = merc_date.group(3)
        if ampm and len(time_str.split(":")) <= 2:
            # Convert 12h to 24h if needed
            receipt["time"] = time_str
        else:
            receipt["time"] = time_str
    else:
        receipt["date"] = parse_receipt_date(text)
        receipt["time"] = parse_receipt_time(text)

    # Cedula
    ced = parse_cedula(text)
    receipt["source_cedula"] = ced
    receipt["cedula_beneficiary"] = ced

    # Amount
    receipt["fiat_amount"] = parse_amount_bs(text)

    # Line-by-line
    for i, line in enumerate(lines):
        line_lower = line.lower()

        # Reference: "Nro. de referencia:" → next line
        if "nro. de referencia" in line_lower or "numero de referencia" in line_lower:
            if i + 1 < len(lines):
                nums = re.findall(r"\d+", lines[i + 1])
                if nums:
                    receipt["reference"] = "".join(nums)
                    receipt["bank_transaction_id"] = lines[i + 1].strip()

        # Source account: "Cuenta origen:" → next line
        if "cuenta origen:" in line_lower:
            if i + 1 < len(lines):
                val = lines[i + 1].strip()
                receipt["source_account"] = val
                receipt["account_debit"] = val

        # Dest account: "Cuenta destino:" → next line
        if "cuenta destino:" in line_lower:
            if i + 1 < len(lines):
                val = lines[i + 1].strip()
                receipt["account_credit"] = val

        # Source phone (pago movil): "Numero celular de origen" → next line
        if any(kw in line_lower for kw in [
            "numero celular de origen", "número celular de origen",
            "nro. celular de origen"
        ]):
            if i + 1 < len(lines):
                receipt["source_phone"] = lines[i + 1].strip()
                receipt["phone_origin"] = lines[i + 1].strip()

        # Dest phone (pago movil)
        if any(kw in line_lower for kw in [
            "numero celular de destino", "número celular de destino",
        ]):
            if i + 1 < len(lines):
                receipt["phone_dest"] = lines[i + 1].strip()

        # Concept: "Concepto:" → next line
        if line_lower.startswith("concepto") and i + 1 < len(lines):
            receipt["concept"] = lines[i + 1].strip()

    return finalize_receipt(receipt)
