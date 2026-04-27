"""
BNC (Banco Nacional de Crédito) bank receipt extractor.

Layout (vertical stacking, label then value on next line):
  Cuenta debitada:         → source/debit account (next line)
  Cuenta abonada:          → dest/credit account + beneficiary name (next line)
  Monto:                   → Bs. amount (next line)
  Concepto:                → concept
  Comisión:                → commission
  Total:                   → total
  Referencia:              → reference (next line, often garbled)

NOTE: BNC receipts have NO date field. Date must come from WhatsApp msg timestamp.
      Sets date_from_whatsapp=True to signal this to the JS layer.
NOTE: Reference is frequently garbled by OCR (bold colored digits misread).
"""

import re
import sys
import os

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__)))))

from utils import parse_spanish_number
from extractors.bank_receipt.base import (
    make_receipt_skeleton,
    parse_cedula,
    parse_amount_bs,
    finalize_receipt,
)


def extract_bnc(text, lines, image_path):
    """Extract data from a BNC bank receipt."""
    receipt = make_receipt_skeleton()
    receipt["bank"] = "BNC"
    receipt["date_from_whatsapp"] = True  # BNC has NO date field

    # Amount — prefer "Monto:" labeled value over generic
    receipt["fiat_amount"] = parse_amount_bs(text)

    # Cedula
    ced = parse_cedula(text)
    receipt["source_cedula"] = ced
    receipt["cedula_beneficiary"] = ced

    # Line-by-line
    for i, line in enumerate(lines):
        line_lower = line.lower()

        # Debit account: "Cuenta debitada:" → next line
        if "cuenta debitada" in line_lower and i + 1 < len(lines):
            val = lines[i + 1].strip()
            receipt["source_account"] = val
            receipt["account_debit"] = val

        # Credit account: "Cuenta abonada:" → next line (includes beneficiary name)
        if "cuenta abonada" in line_lower and i + 1 < len(lines):
            receipt["account_credit"] = lines[i + 1].strip()

        # Reference: "Referencia:" → next line (often garbled)
        if line_lower.startswith("referencia") and i + 1 < len(lines):
            ref_line = lines[i + 1]
            nums = re.findall(r"\d+", ref_line)
            if nums:
                receipt["reference"] = "".join(nums)

        # Concept: "Concepto:" → next line
        if line_lower.startswith("concepto") and i + 1 < len(lines):
            receipt["concept"] = lines[i + 1].strip()

    return finalize_receipt(receipt)
