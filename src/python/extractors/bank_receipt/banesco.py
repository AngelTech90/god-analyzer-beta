"""
Banesco bank receipt extractor.
Handles: bank transfer ("Operación Exitosa") and pago movil.

Layout (pago movil — column top-to-bottom):
  NÚMERO DE REFERENCIA   → reference number (next line)
  FECHA                  → date + time (next line)
  NÚMERO CELULAR DE ORIGEN → phone_origin (next line, may be masked)
  NÚMERO CELULAR DE DESTINO → phone_dest (next line)
  IDENTIFICACIÓN RECEPTOR → cedula (next line)
  BANCO EMISOR           → bank_origin (next line)
  BANCO RECEPTOR         → bank_dest (next line)
  MONTO DE LA OPERACIÓN  → Bs. amount (next line)
  CONCEPTO               → concept (next line)

Layout (bank transfer — column top-to-bottom):
  NÚMERO DE REFERENCIA → reference number
  FECHA → date + time
  DESDE MI CUENTA → source account (next line)
  NOMBRE DEL BANCO → bank name
  BENEFICIARIO → recipient name
  NÚMERO DE CUENTA → recipient account
  MONTO → Bs. amount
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
    parse_amount_fallback,
    finalize_receipt,
)


def extract_banesco(text, lines, image_path):
    """Extract data from a Banesco bank receipt (transfer or pago movil)."""
    receipt = make_receipt_skeleton()
    receipt["bank"] = "Banesco"

    # Detect pago movil variant
    text_lower = text.lower()
    is_pm = any(kw in text_lower for kw in [
        "celular de origen", "celular de destino",
        "número celular", "numero celular",
    ])
    receipt["is_pago_movil"] = is_pm

    # Date and time
    receipt["date"] = parse_receipt_date(text)
    receipt["time"] = parse_receipt_time(text)

    # Amount (Bs.)
    receipt["fiat_amount"] = parse_amount_bs(text)
    if receipt["fiat_amount"] is None:
        receipt["fiat_amount"] = parse_amount_fallback(text)

    # Cedula
    ced = parse_cedula(text)
    receipt["source_cedula"] = ced
    receipt["cedula_beneficiary"] = ced

    # Line-by-line parsing for Banesco's column layout
    for i, line in enumerate(lines):
        line_lower = line.lower()

        # Reference number: label on one line, value on next
        if "numero de referencia" in line_lower or "número de referencia" in line_lower:
            nums = re.findall(r"\d+", line)
            if nums:
                receipt["reference"] = "".join(nums)
            elif i + 1 < len(lines):
                nums = re.findall(r"\d+", lines[i + 1])
                if nums:
                    receipt["reference"] = "".join(nums)

        # Source account: "DESDE MI CUENTA" → next line has account info
        if "desde mi cuenta" in line_lower and i + 1 < len(lines):
            receipt["source_account"] = lines[i + 1]
            receipt["account_debit"] = lines[i + 1]

        # Bank transaction ID (Banesco pago movil uses "Nro. de Referencia:")
        if "nro. de referencia:" in line_lower:
            nums = re.findall(r"\d+", line)
            if nums:
                receipt["bank_transaction_id"] = "".join(nums)
            elif i + 1 < len(lines):
                receipt["bank_transaction_id"] = lines[i + 1]

        # Phone origin (pago movil): NÚMERO CELULAR DE ORIGEN (accent ú!)
        if any(kw in line_lower for kw in [
            "numero celular de origen", "número celular de origen",
            "nro. celular de origen"
        ]):
            if i + 1 < len(lines):
                receipt["source_phone"] = lines[i + 1].strip()
                receipt["phone_origin"] = lines[i + 1].strip()

        # Phone dest (pago movil): NÚMERO CELULAR DE DESTINO
        if any(kw in line_lower for kw in [
            "numero celular de destino", "número celular de destino",
            "nro. celular de destino"
        ]):
            if i + 1 < len(lines):
                receipt["phone_dest"] = lines[i + 1].strip()

        # Bank origin: BANCO EMISOR → next line
        if "banco emisor" in line_lower and i + 1 < len(lines):
            receipt["bank_origin"] = lines[i + 1].strip()

        # Bank dest: BANCO RECEPTOR → next line
        if "banco receptor" in line_lower and i + 1 < len(lines):
            receipt["bank_dest"] = lines[i + 1].strip()

        # Concept: CONCEPTO → next line
        if line_lower.strip() == "concepto" or line_lower.startswith("concepto"):
            if i + 1 < len(lines):
                receipt["concept"] = lines[i + 1].strip()

        # Recipient account (transfer): NÚMERO DE CUENTA → next line
        if "numero de cuenta" in line_lower or "número de cuenta" in line_lower:
            if i + 1 < len(lines):
                receipt["account_credit"] = lines[i + 1].strip()

    return finalize_receipt(receipt)
