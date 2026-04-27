"""
Generic/fallback bank receipt extractor.
Used when no specific bank extractor matches.
"""

import re
import sys
import os

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__)))))

from extractors.bank_receipt.base import (
    make_receipt_skeleton,
    parse_receipt_date,
    parse_receipt_time,
    parse_reference,
    parse_cedula,
    parse_amount_bs,
    parse_amount_fallback,
    finalize_receipt,
)


def extract_generic(text, lines, image_path):
    """Best-effort extraction for unknown bank receipts."""
    receipt = make_receipt_skeleton()

    # Date, time, reference, cedula
    receipt["date"] = parse_receipt_date(text)
    receipt["time"] = parse_receipt_time(text)
    receipt["reference"] = parse_reference(text)
    ced = parse_cedula(text)
    receipt["source_cedula"] = ced
    receipt["cedula_beneficiary"] = ced

    # Amount
    receipt["fiat_amount"] = parse_amount_bs(text)
    if receipt["fiat_amount"] is None:
        receipt["fiat_amount"] = parse_amount_fallback(text)

    # Line-by-line parsing for common patterns
    for i, line in enumerate(lines):
        line_lower = line.lower()

        # Bank transaction ID
        if "nro. de referencia:" in line_lower or "numero de referencia" in line_lower:
            nums = re.findall(r"\d+", line)
            if nums:
                receipt["bank_transaction_id"] = "".join(nums)
            elif i + 1 < len(lines):
                receipt["bank_transaction_id"] = lines[i + 1]

        # Source phone
        if "numero celular de origen" in line_lower:
            nums = re.findall(r"\d+", line)
            if nums:
                receipt["source_phone"] = "".join(nums)
                receipt["phone_origin"] = "".join(nums)
            elif i + 1 < len(lines):
                receipt["source_phone"] = lines[i + 1]
                receipt["phone_origin"] = lines[i + 1]

        # Dest phone
        if "numero celular de destino" in line_lower:
            if i + 1 < len(lines):
                receipt["phone_dest"] = lines[i + 1].strip()

        # Source account
        if "cuenta origen:" in line_lower:
            after_colon = line.split(":", 1)[-1].strip() if ":" in line else ""
            if after_colon:
                receipt["source_account"] = after_colon
                receipt["account_debit"] = after_colon
            elif i + 1 < len(lines):
                receipt["source_account"] = lines[i + 1]
                receipt["account_debit"] = lines[i + 1]
        elif "desde mi cuenta" in line_lower and i + 1 < len(lines):
            receipt["source_account"] = lines[i + 1]
            receipt["account_debit"] = lines[i + 1]

        # Concept
        if line_lower.startswith("concepto") and i + 1 < len(lines):
            receipt["concept"] = lines[i + 1].strip()

    return finalize_receipt(receipt)
