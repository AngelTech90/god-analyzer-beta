"""
Bancamiga bank receipt extractor.

Layout (vertical stacking, ALL CAPS labels):
  NUMERO DE REFERENCIA:    → reference
  value
  MONTO DE LA OPERACIÓN:   → Bs. amount
  value
  CI/RIF BENEFICIARIO:     → cedula
  value
  CUENTA A DEBITAR:        → source/debit account
  value
  CUENTA A ACREDITAR:      → dest/credit account
  value
  FECHA:                   → date + time (DD/MM/YY HH:MM am/pm)
  value
  CONCEPTO:                → concept
  value

NOTE: Uses 2-digit year (DD/MM/YY → prepend "20" to get 4-digit).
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


def extract_bancamiga(text, lines, image_path):
    """Extract data from a Bancamiga bank receipt."""
    receipt = make_receipt_skeleton()
    receipt["bank"] = "Bancamiga"

    # Amount
    receipt["fiat_amount"] = parse_amount_bs(text)

    # Cedula
    ced = parse_cedula(text)
    receipt["source_cedula"] = ced
    receipt["cedula_beneficiary"] = ced

    # Line-by-line: label on one line, value on next
    for i, line in enumerate(lines):
        line_lower = line.lower()

        # Reference
        if "numero de referencia" in line_lower or "número de referencia" in line_lower:
            if i + 1 < len(lines):
                nums = re.findall(r"\d+", lines[i + 1])
                if nums:
                    receipt["reference"] = "".join(nums)

        # Debit account (CUENTA A DEBITAR)
        if "cuenta a debitar" in line_lower and i + 1 < len(lines):
            val = lines[i + 1].strip()
            receipt["source_account"] = val
            receipt["account_debit"] = val

        # Credit account (CUENTA A ACREDITAR)
        if "cuenta a acreditar" in line_lower and i + 1 < len(lines):
            receipt["account_credit"] = lines[i + 1].strip()

        # Date + time: "17/04/26 02:58 am" — note 2-digit year
        if "fecha" in line_lower and i + 1 < len(lines):
            date_line = lines[i + 1]
            # DD/MM/YY format
            date_match = re.search(r"(\d{2}/\d{2}/\d{2,4})", date_line)
            if date_match:
                raw_date = date_match.group(1)
                # Convert 2-digit year to 4-digit
                parts = raw_date.split("/")
                if len(parts) == 3 and len(parts[2]) == 2:
                    parts[2] = "20" + parts[2]
                    raw_date = "/".join(parts)
                receipt["date"] = raw_date

            time_match = re.search(r"(\d{1,2}:\d{2})\s*(am|pm)?", date_line, re.IGNORECASE)
            if time_match:
                receipt["time"] = time_match.group(1)

        # Concept
        if line_lower.startswith("concepto") and i + 1 < len(lines):
            receipt["concept"] = lines[i + 1].strip()

    return finalize_receipt(receipt)
